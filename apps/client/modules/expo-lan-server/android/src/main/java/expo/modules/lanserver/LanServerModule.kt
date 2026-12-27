package expo.modules.lanserver

import android.content.Context
import android.content.res.AssetManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import fi.iki.elonen.NanoHTTPD
import fi.iki.elonen.NanoWSD
import fi.iki.elonen.NanoWSD.WebSocket
import fi.iki.elonen.NanoWSD.WebSocketFrame
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.Socket
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlin.concurrent.thread

/**
 * `LanServer` Expo native module — embeds a NanoHTTPD WebSocket
 * server inside the app process so the host can accept guest
 * connections over LAN. Mirrors the JS bridge in
 * `apps/client/modules/expo-lan-server/src/LanServer.ts`.
 *
 * Autolinked via `apps/client/package.json`'s
 * `"expo-lan-server": "file:./modules/expo-lan-server"` dependency,
 * so any Android dev / preview / production build ships with this
 * module. Expo Go and the web bundle don't load it —
 * `requireOptionalNativeModule` returns null on the JS side and the
 * lobby falls back to manual host-URL entry.
 *
 * Connections are tagged with a UUID `id`; events fire as
 *   - `connection` { id, query }
 *   - `message`    { id, data }
 *   - `close`      { id }
 *   - `hostFound`  { name, host, port }   (mDNS discovery)
 *   - `hostLost`   { name }
 *
 * The companion `MatchSession` (running in the host's app process)
 * handles each `connection` like a `partyserver` connection: the
 * `hello` message says who joins, all `message` events go through the
 * same dispatch logic the Cloudflare Worker uses, and replies are
 * emitted via `send(id, data)`.
 *
 * mDNS advertisement + discovery are wired through `NsdManager` —
 * service type `_modernmahjong._tcp.`, browse callbacks fan out via
 * the `hostFound` / `hostLost` events. Static-asset HTTP responses
 * (the bundled web export under `assets/lan-bundle/`) let guests
 * browser-join over LAN without installing the app. Inbound
 * matchCode + origin validation is delegated to
 * `MatchSession.applyClientMessage`, same as the Worker.
 */
class LanServerModule : Module() {
  // Guards server start/stop/destroy lifecycle transitions so port 7777 can
  // never leak across concurrent `start()`, `stop()`, or `OnDestroy` calls.
  private val serverLock = Any()
  @Volatile
  private var server: WSDServer? = null
  @Volatile
  private var destroyed = false
  private val stopSeq = AtomicLong(0L)
  // Map<connectionId, ManagedSocket> so JS-side `send({ id, data })` can
  // enqueue onto a bounded per-socket outbound queue without blocking Expo
  // module worker threads on TCP writes. `ConcurrentHashMap` + `socketsLock`
  // guard atomic capacity checks and teardown across NanoWSD reader threads,
  // per-socket writer threads, and Expo module worker threads.
  private val sockets = ConcurrentHashMap<String, ManagedSocket>()
  private val socketsLock = Any()

  // mDNS state — at most one advertisement and one active discovery
  // session per process. All mutable NSD fields are guarded by `nsdLock`.
  private val nsdLock = Any()
  private var nsdManager: NsdManager? = null
  private var registrationListener: NsdManager.RegistrationListener? = null
  private var discoveryListener: NsdManager.DiscoveryListener? = null
  private var discoveryGen: Long = 0L
  // Resolves are async-callback-based; we serialise them so the
  // upstream `NsdManager` doesn't reject overlapping
  // `resolveService` calls (it tolerates one in-flight at a time on
  // older API levels). `resolveInFlight` tracks OS callback completion
  // independently of `stopNsdDiscovery()` / `startNsdDiscovery()`.
  private val resolveQueue = LinkedHashMap<String, NsdServiceInfo>()
  private var resolveInFlight = false

  override fun definition() = ModuleDefinition {
    Name("LanServer")

    Constants("isSupported" to true)

    Events("connection", "message", "close", "hostFound", "hostLost")

    AsyncFunction("start") { opts: Map<String, Any?> ->
      val port = (opts["port"] as? Number)?.toInt() ?: 0
      val wsPath = (opts["wsPath"] as? String) ?: "/ws"
      val ctx = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val bound = synchronized(serverLock) {
        if (destroyed) throw Exceptions.ReactContextLost()
        stopServerLocked()
        val stopBefore = stopSeq.get()
        val srv = WSDServer(port, wsPath, this@LanServerModule, ctx.assets)
        try {
          srv.start(READ_TIMEOUT_MS, false)
        } catch (e: Exception) {
          stopServerInstance(srv)
          throw e
        }
        if (destroyed) {
          stopServerInstance(srv)
          throw Exceptions.ReactContextLost()
        }
        if (stopSeq.get() != stopBefore) {
          stopServerInstance(srv)
          throw IllegalStateException("start aborted by concurrent stop")
        }
        server = srv
        srv.listeningPort
      }
      val addresses = lanAddresses(ctx, bound)
      mapOf("port" to bound, "addresses" to addresses)
    }

    AsyncFunction("stop") {
      stopServer()
    }

    AsyncFunction("send") { opts: Map<String, Any?> ->
      val id = opts["id"] as? String
        ?: throw IllegalArgumentException("send: missing connection id")
      val data = opts["data"] as? String
        ?: throw IllegalArgumentException("send: missing data")
      val conn = sockets[id]
        ?: throw IllegalStateException("send: connection $id not open")
      if (!conn.enqueueText(data)) {
        evictSlowConnection(id, conn)
        throw IllegalStateException("send: connection $id slow consumer evicted")
      }
    }

    // Close a single connection by id. Used by the host-side LAN
    // bridge to evict a duplicate seat-holder when the same player
    // reconnects on a fresh WS (the `MatchSession` dispatches a
    // `closeConnection` Outbound for the stale socket). Missing-id
    // is silently tolerated — the bridge sometimes asks to close a
    // socket that's already gone, and a thrown error there would
    // bubble up through the JS-side promise as a noise log.
    AsyncFunction("close") { opts: Map<String, Any?> ->
      val id = opts["id"] as? String
        ?: throw IllegalArgumentException("close: missing connection id")
      val conn = synchronized(socketsLock) { sockets.remove(id) } ?: return@AsyncFunction
      conn.requestClose(NanoWSD.WebSocketFrame.CloseCode.NormalClosure, "evicted")
      conn.awaitClose(System.nanoTime() + EVICT_CLOSE_GRACE_MS * 1_000_000L)
    }

    AsyncFunction("advertise") { opts: Map<String, Any?> ->
      val serviceName = opts["serviceName"] as? String
        ?: throw IllegalArgumentException("advertise: missing serviceName")
      val port = (opts["port"] as? Number)?.toInt()
        ?: throw IllegalArgumentException("advertise: missing port")
      registerService(serviceName, port)
    }

    AsyncFunction("unadvertise") {
      unregisterService()
    }

    AsyncFunction("startDiscovery") {
      startNsdDiscovery()
    }

    AsyncFunction("stopDiscovery") {
      stopNsdDiscovery()
    }

    OnDestroy {
      destroyed = true
      stopServer()
      unregisterService()
      stopNsdDiscovery()
    }
  }

  /**
   * Atomically admit a newly opened LAN WebSocket up to [MAX_LAN_SOCKETS].
   * Returns `false` when at capacity or when the owning server is stopping so
   * the caller can close the connection cleanly without spawning a writer thread
   * or emitting JS events.
   */
  internal fun tryRegisterConnection(
    id: String,
    query: String,
    conn: ManagedSocket,
    isOwnerStopping: () -> Boolean,
  ): Boolean {
    val admitted = synchronized(socketsLock) {
      if (isOwnerStopping() || sockets.size >= MAX_LAN_SOCKETS) {
        false
      } else {
        sockets[id] = conn
        true
      }
    }
    if (!admitted) return false
    try {
      sendEvent("connection", mapOf("id" to id, "query" to query))
    } catch (e: Exception) {
      removeIfRegistered(id, conn)
      throw e
    }
    return true
  }

  internal fun isConnectionRegistered(id: String, expected: ManagedSocket? = null): Boolean =
    synchronized(socketsLock) {
      val current = sockets[id] ?: return@synchronized false
      expected == null || current === expected
    }

  /**
   * Atomically remove [id] from the registered socket map (when [expected] is
   * null or matches the current entry). Returns `true` iff this call removed
   * the socket, guaranteeing every admitted socket frees its capacity slot and
   * emits `"close"` at most once even if `onClose`, `onException`, writer I/O
   * failure, or slow-consumer eviction race.
   */
  internal fun removeIfRegistered(id: String, expected: ManagedSocket? = null): Boolean =
    synchronized(socketsLock) {
      val current = sockets[id] ?: return@synchronized false
      if (expected != null && current !== expected) return@synchronized false
      sockets.remove(id)
      true
    }

  internal fun onWriterBroken(id: String, conn: ManagedSocket) {
    evictSlowConnection(id, conn)
  }

  private fun evictSlowConnection(id: String, conn: ManagedSocket) {
    if (!removeIfRegistered(id, conn)) return
    conn.abortTransport()
    emitClose(id)
  }

  internal fun emitMessage(id: String, data: String) {
    sendEvent("message", mapOf("id" to id, "data" to data))
  }

  internal fun emitClose(id: String) {
    sendEvent("close", mapOf("id" to id))
  }

  private fun drainAndCloseSockets(stoppingServer: WSDServer? = null) {
    val toClose: List<ManagedSocket>
    synchronized(socketsLock) {
      stoppingServer?.markStopping()
      toClose = sockets.values.toList()
      sockets.clear()
    }
    if (toClose.isEmpty()) return
    for (conn in toClose) {
      conn.requestClose(NanoWSD.WebSocketFrame.CloseCode.GoingAway, "server stopping")
    }
    val deadlineNanos = System.nanoTime() + CLOSE_GRACE_MS * 1_000_000L
    for (conn in toClose) {
      conn.awaitClose(deadlineNanos)
    }
  }

  private fun stopServerInstance(srv: WSDServer) {
    drainAndCloseSockets(srv)
    try {
      srv.stop()
    } catch (_: Exception) {
      // Already stopped.
    }
    // Sweep any socket/ping thread admitted before `srv.stop()` joined the acceptor.
    drainAndCloseSockets()
  }

  private fun stopServerLocked() {
    val srv = server
    server = null
    if (srv != null) {
      stopServerInstance(srv)
    } else {
      drainAndCloseSockets()
    }
  }

  private fun stopServer() {
    stopSeq.incrementAndGet()
    synchronized(serverLock) {
      stopServerLocked()
    }
  }

  private fun ensureNsdLocked(): NsdManager {
    val cached = nsdManager
    if (cached != null) return cached
    val ctx = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val mgr = ctx.applicationContext.getSystemService(Context.NSD_SERVICE) as? NsdManager
      ?: throw IllegalStateException("NSD_SERVICE unavailable")
    nsdManager = mgr
    return mgr
  }

  /**
   * Register `_modernmahjong._tcp.` for `serviceName` on `port`.
   * Replaces any existing registration on this module instance.
   */
  private fun registerService(serviceName: String, port: Int) {
    synchronized(nsdLock) {
      val mgr = ensureNsdLocked()
      unregisterServiceLocked()

      val info = NsdServiceInfo().apply {
        this.serviceName = serviceName
        this.serviceType = SERVICE_TYPE
        this.port = port
      }
      val listener = object : NsdManager.RegistrationListener {
        override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {}
        override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
          synchronized(nsdLock) {
            if (registrationListener === this) {
              registrationListener = null
            }
          }
        }

        override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
          synchronized(nsdLock) {
            if (registrationListener === this) {
              registrationListener = null
            }
          }
        }

        override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
          synchronized(nsdLock) {
            if (registrationListener === this) {
              registrationListener = null
            }
          }
        }
      }
      registrationListener = listener
      try {
        mgr.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
      } catch (e: Exception) {
        if (registrationListener === listener) {
          registrationListener = null
        }
        throw e
      }
    }
  }

  private fun unregisterService() {
    synchronized(nsdLock) {
      unregisterServiceLocked()
    }
  }

  private fun unregisterServiceLocked() {
    val mgr = nsdManager ?: return
    val listener = registrationListener ?: return
    registrationListener = null
    try {
      mgr.unregisterService(listener)
    } catch (_: IllegalArgumentException) {
      // Already unregistered.
    }
  }

  private fun startNsdDiscovery() {
    synchronized(nsdLock) {
      val mgr = ensureNsdLocked()
      stopNsdDiscoveryLocked()

      val gen = ++discoveryGen
      val listener = object : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(serviceType: String) {}
        override fun onDiscoveryStopped(serviceType: String) {
          synchronized(nsdLock) {
            if (discoveryListener === this) {
              discoveryListener = null
            }
          }
        }

        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
          synchronized(nsdLock) {
            if (discoveryListener === this) {
              discoveryListener = null
              discoveryGen++
              resolveQueue.clear()
            }
          }
        }

        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {
          synchronized(nsdLock) {
            if (discoveryListener === this) {
              discoveryListener = null
            }
          }
        }

        override fun onServiceFound(serviceInfo: NsdServiceInfo) {
          val name = serviceInfo.serviceName ?: return
          synchronized(nsdLock) {
            if (gen != discoveryGen || discoveryListener !== this) return
            // Resolve to get the actual host + port. NsdManager only
            // tolerates one in-flight resolve at a time on older API
            // levels, so we queue up.
            resolveQueue[name] = serviceInfo
            drainResolveQueueLocked()
          }
        }

        override fun onServiceLost(serviceInfo: NsdServiceInfo) {
          val name = serviceInfo.serviceName ?: return
          val shouldEmit = synchronized(nsdLock) {
            if (gen != discoveryGen || discoveryListener !== this) return@synchronized false
            resolveQueue.remove(name)
            true
          }
          if (shouldEmit) {
            sendEvent("hostLost", mapOf("name" to name))
          }
        }
      }
      discoveryListener = listener
      try {
        mgr.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
      } catch (e: Exception) {
        if (discoveryListener === listener) {
          discoveryListener = null
          discoveryGen++
          resolveQueue.clear()
        }
        throw e
      }
    }
  }

  private fun stopNsdDiscovery() {
    synchronized(nsdLock) {
      stopNsdDiscoveryLocked()
    }
  }

  private fun stopNsdDiscoveryLocked() {
    val mgr = nsdManager
    val listener = discoveryListener
    discoveryListener = null
    discoveryGen++
    resolveQueue.clear()
    // Do not reset `resolveInFlight` here: an in-flight `resolveService`
    // remains active inside Android's NsdManager until its callback fires.
    // Keeping it true prevents overlapping resolves (`FAILURE_ALREADY_ACTIVE`
    // on Android < 14) across rapid stop/start cycles; the bumped
    // `discoveryGen` suppresses any stale `"hostFound"` event when it finishes.
    if (mgr != null && listener != null) {
      try {
        mgr.stopServiceDiscovery(listener)
      } catch (_: IllegalArgumentException) {
        // Already stopped.
      }
    }
  }

  private fun drainResolveQueueLocked() {
    if (resolveInFlight) return
    if (discoveryListener == null) {
      resolveQueue.clear()
      return
    }
    val mgr = nsdManager ?: return
    while (!resolveInFlight && discoveryListener != null) {
      val iterator = resolveQueue.entries.iterator()
      if (!iterator.hasNext()) return
      val info = iterator.next().value
      iterator.remove()
      resolveInFlight = true
      val gen = discoveryGen

      val resolveListener = object : NsdManager.ResolveListener {
        override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
          synchronized(nsdLock) {
            resolveInFlight = false
            drainResolveQueueLocked()
          }
        }

        override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
          val shouldEmit = synchronized(nsdLock) {
            resolveInFlight = false
            val current = gen == discoveryGen && discoveryListener != null
            drainResolveQueueLocked()
            current
          }
          if (!shouldEmit) return
          val host = resolveServiceHost(serviceInfo)
          if (host != null) {
            sendEvent(
              "hostFound",
              mapOf(
                "name" to serviceInfo.serviceName,
                "host" to host,
                "port" to serviceInfo.port,
              ),
            )
          }
        }
      }
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
          // The newer overload accepts an Executor; we just hand it to
          // the main thread via a no-op `Runnable::run` since the
          // resolve callback is already async.
          mgr.resolveService(info, Runnable::run, resolveListener)
        } else {
          @Suppress("DEPRECATION")
          mgr.resolveService(info, resolveListener)
        }
      } catch (_: Exception) {
        resolveInFlight = false
      }
    }
  }

  /**
   * Select a URL-safe host literal from a resolved mDNS [NsdServiceInfo].
   * On Android 14+ (API 34+), `serviceInfo.host` is deprecated and often
   * returns an unbracketed link-local IPv6 address (`fe80::...%wlan0`),
   * producing an invalid `http://` / `ws://` URL. Prefer the first
   * non-loopback `Inet4Address` from `serviceInfo.hostAddresses`, falling
   * back to a bracketed IPv6 literal with any `%scopeId` stripped.
   */
  private fun resolveServiceHost(serviceInfo: NsdServiceInfo): String? {
    val candidates: List<InetAddress> =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val modern = serviceInfo.hostAddresses
        if (modern.isNotEmpty()) modern else legacyHostAddresses(serviceInfo)
      } else {
        legacyHostAddresses(serviceInfo)
      }
    return selectBestHostAddress(candidates)
  }

  @Suppress("DEPRECATION")
  private fun legacyHostAddresses(serviceInfo: NsdServiceInfo): List<InetAddress> =
    listOfNotNull(serviceInfo.host)

  private fun selectBestHostAddress(addresses: List<InetAddress>): String? {
    val nonLoopback = addresses.filter { !it.isLoopbackAddress }
    val preferredV4 = nonLoopback.firstOrNull { it is Inet4Address && !it.isLinkLocalAddress }
      ?: nonLoopback.firstOrNull { it is Inet4Address }
    if (preferredV4 != null) return formatHostAddress(preferredV4)

    val preferredV6 = nonLoopback.firstOrNull { it is Inet6Address && !it.isLinkLocalAddress }
      ?: nonLoopback.firstOrNull { it is Inet6Address }
    if (preferredV6 != null) return formatHostAddress(preferredV6)

    val other = nonLoopback.firstOrNull() ?: return null
    return formatHostAddress(other)
  }

  private fun formatHostAddress(addr: InetAddress): String? {
    val raw = addr.hostAddress?.takeIf { it.isNotBlank() } ?: return null
    if (addr is Inet6Address || raw.contains(':')) {
      val stripped = raw.substringBefore('%').removePrefix("[").removeSuffix("]")
      return if (stripped.isNotEmpty()) "[$stripped]" else null
    }
    return raw
  }

  internal data class InterfaceAddressCandidate(
    val interfaceName: String,
    val ipv4: String,
    val isUp: Boolean = true,
    val isLoopback: Boolean = false,
  )

  private sealed class OutboundItem {
    data class Text(val data: String, val bytes: Int) : OutboundItem()
    data class Close(
      val code: WebSocketFrame.CloseCode,
      val reason: String,
    ) : OutboundItem()
  }

  /**
   * Per-socket bounded outbound queue backed by a dedicated daemon writer thread.
   * Keeps JS `send()` calls non-blocking and isolates slow/stalled guests so
   * they can never head-of-line block other players or starve Expo's worker pool.
   * Also emits periodic WebSocket keepalive pings when idle or on schedule.
   */
  internal class ManagedSocket(
    private val id: String,
    private val ws: WebSocket,
    private val rawSocket: Socket?,
    private val onBroken: (String, ManagedSocket) -> Unit,
  ) {
    private val stateLock = Any()
    private val queue = ArrayBlockingQueue<OutboundItem>(MAX_OUTBOUND_QUEUE)
    private var queuedBytes = 0
    private var closed = false
    private var writerThread: Thread? = null

    fun startWriter() {
      synchronized(stateLock) {
        if (closed || writerThread != null) return
        writerThread = thread(isDaemon = true, name = "lan-write-$id") {
          runWriterLoop()
        }
      }
    }

    fun enqueueText(data: String): Boolean {
      val byteLen = data.toByteArray(Charsets.UTF_8).size
      if (byteLen > MAX_OUTBOUND_BYTES) return false
      synchronized(stateLock) {
        if (closed) return false
        if (queuedBytes + byteLen > MAX_OUTBOUND_BYTES) return false
        if (!queue.offer(OutboundItem.Text(data, byteLen))) return false
        queuedBytes += byteLen
        return true
      }
    }

    fun requestClose(code: WebSocketFrame.CloseCode, reason: String) {
      val mustAbort = synchronized(stateLock) {
        if (closed) return
        closed = true
        !queue.offer(OutboundItem.Close(code, reason))
      }
      if (mustAbort) {
        abortTransport()
      }
    }

    fun awaitClose(deadlineNanos: Long) {
      val t = synchronized(stateLock) { writerThread }
      if (t != null && t !== Thread.currentThread()) {
        val remainingMs = (deadlineNanos - System.nanoTime()) / 1_000_000L
        if (remainingMs > 0L) {
          try {
            t.join(remainingMs)
          } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
          }
        }
        if (t.isAlive) {
          abortTransport()
        }
      } else {
        abortTransport()
      }
    }

    fun abortTransport() {
      val t = synchronized(stateLock) {
        closed = true
        queue.clear()
        queuedBytes = 0
        writerThread
      }
      if (t != null && t !== Thread.currentThread()) {
        t.interrupt()
      }
      try {
        rawSocket?.close()
      } catch (_: IOException) {
        // Already closed.
      }
      if (rawSocket == null) {
        thread(isDaemon = true, name = "lan-abort-$id") {
          try {
            ws.close(WebSocketFrame.CloseCode.GoingAway, "aborted", false)
          } catch (_: IOException) {
            // Already closed.
          }
        }
      }
    }

    private fun runWriterLoop() {
      var nextPingAtNanos = System.nanoTime() + PING_EVERY_NANOS
      try {
        while (!Thread.currentThread().isInterrupted) {
          val waitNanos = nextPingAtNanos - System.nanoTime()
          val item = if (waitNanos <= 0L) {
            null
          } else {
            queue.poll(waitNanos, TimeUnit.NANOSECONDS)
          }
          if (item == null) {
            if (!ws.isOpen) break
            // A player who is thinking sends nothing, but every WebSocket client answers
            // pings by itself, holding off NanoHTTPD's read timeout until they vanish.
            ws.ping(ByteArray(0))
            nextPingAtNanos = System.nanoTime() + PING_EVERY_NANOS
            continue
          }
          when (item) {
            is OutboundItem.Text -> {
              synchronized(stateLock) {
                queuedBytes -= item.bytes
                if (queuedBytes < 0) queuedBytes = 0
              }
              if (!ws.isOpen) break
              ws.send(item.data)
            }
            is OutboundItem.Close -> {
              try {
                ws.close(item.code, item.reason, false)
              } catch (_: IOException) {
                // Already torn down.
              }
              try {
                rawSocket?.close()
              } catch (_: IOException) {
                // Already torn down.
              }
              break
            }
          }
        }
      } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
      } catch (_: IOException) {
        // Socket closed or broken; onBroken handles cleanup if still registered.
      } finally {
        val shouldNotifyBroken = synchronized(stateLock) {
          val notify = !closed
          closed = true
          queue.clear()
          queuedBytes = 0
          notify
        }
        if (shouldNotifyBroken) {
          onBroken(id, this)
        }
      }
    }
  }

  companion object {
    private const val SERVICE_TYPE = "_modernmahjong._tcp."

    /** Longest silence on a socket before NanoHTTPD drops it, WebSockets included. */
    private const val READ_TIMEOUT_MS = 20_000

    /** Interval between keepalive pings sent by each socket's writer thread. */
    private const val PING_EVERY_NANOS = 5_000L * 1_000_000L

    /** Shared deadline for draining outbound queues during server stop. */
    private const val CLOSE_GRACE_MS = 200L

    /** Deadline for draining an evicted duplicate seat-holder's close frame. */
    private const val EVICT_CLOSE_GRACE_MS = 100L

    /** Hard cap on queued outbound frames per socket before evicting a slow consumer. */
    internal const val MAX_OUTBOUND_QUEUE = 128

    /** Hard cap on queued outbound UTF-8 bytes per socket (2 MiB). */
    internal const val MAX_OUTBOUND_BYTES = 2 * 1024 * 1024

    /** Hard cap on inbound WebSocket frame size (64 KiB) before crossing the RN JSI bridge. */
    internal const val MAX_WS_MESSAGE_BYTES = 64 * 1024

    /** Hard cap on concurrent LAN WebSocket connections per host process. */
    internal const val MAX_LAN_SOCKETS = 32

    private val EXCLUDED_IFACE_PREFIXES = listOf(
      "v4-rmnet",
      "clat",
      "ccmni",
      "seth_lte",
      "rmnet",
      "tun",
      "ppp",
      "wg",
      "tailscale",
    )

    internal fun isExcludedInterfaceName(rawName: String): Boolean {
      val name = rawName.lowercase(Locale.ROOT)
      return EXCLUDED_IFACE_PREFIXES.any { name.startsWith(it) }
    }

    internal fun isRfc1918Ipv4(host: String): Boolean {
      val parts = host.split('.')
      if (parts.size != 4) return false
      val a = parts[0].toIntOrNull() ?: return false
      val b = parts[1].toIntOrNull() ?: return false
      val c = parts[2].toIntOrNull() ?: return false
      val d = parts[3].toIntOrNull() ?: return false
      if (a !in 0..255 || b !in 0..255 || c !in 0..255 || d !in 0..255) return false
      return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
    }

    /**
     * Combine Wi-Fi `LinkProperties` hosts with interface fallback candidates.
     * Fallback strictly excludes cellular, 464XLAT, and VPN interfaces and only
     * admits RFC 1918 private LAN/hotspot ranges (`10.0.0.0/8`, `172.16.0.0/12`,
     * `192.168.0.0/16`), returning an empty list on cellular-only devices.
     */
    internal fun selectLanAddresses(
      wifiHosts: List<String>,
      ifaceCandidates: List<InterfaceAddressCandidate>,
      port: Int,
    ): List<String> {
      val out = mutableListOf<String>()
      fun addUnique(host: String) {
        val candidate = "http://$host:$port"
        if (!out.contains(candidate)) out.add(candidate)
      }
      for (host in wifiHosts) {
        addUnique(host)
      }
      for (cand in ifaceCandidates) {
        if (!cand.isUp || cand.isLoopback) continue
        if (isExcludedInterfaceName(cand.interfaceName)) continue
        if (!isRfc1918Ipv4(cand.ipv4)) continue
        addUnique(cand.ipv4)
      }
      return out
    }
  }

  /**
   * Discover all routable IPv4 addresses for LAN hosting. Prefer the
   * active Wi-Fi network's `LinkProperties` on API 23+ (replaces
   * deprecated `WifiManager.connectionInfo.ipAddress`, which returns 0
   * on Android 12+ without location permissions and avoids selecting
   * VPN / cellular interfaces ahead of Wi-Fi).
   */
  private fun lanAddresses(context: Context, port: Int): List<String> {
    val wifiHosts = mutableListOf<String>()
    val ifaceCandidates = mutableListOf<InterfaceAddressCandidate>()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE)
          as? ConnectivityManager
        if (cm != null) {
          val networks = buildList {
            cm.activeNetwork?.let { add(it) }
            @Suppress("DEPRECATION")
            for (n in cm.allNetworks) if (!contains(n)) add(n)
          }
          for (net in networks) {
            val caps = cm.getNetworkCapabilities(net) ?: continue
            if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue
            // A VPN over Wi-Fi reports Wi-Fi too, but guests can't reach its address.
            if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue
            val props = cm.getLinkProperties(net) ?: continue
            val ifaceName = props.interfaceName ?: ""
            if (ifaceName.isNotEmpty() && isExcludedInterfaceName(ifaceName)) continue
            for (linkAddr in props.linkAddresses) {
              val addr = linkAddr.address
              if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                addr.hostAddress?.let { wifiHosts.add(it) }
              }
            }
          }
        }
      }
      if (wifiHosts.isEmpty() && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        @Suppress("DEPRECATION")
        val wifiIpInt = wm?.connectionInfo?.ipAddress ?: 0
        if (wifiIpInt != 0) {
          val wifiIp = "%d.%d.%d.%d".format(
            wifiIpInt and 0xff,
            wifiIpInt shr 8 and 0xff,
            wifiIpInt shr 16 and 0xff,
            wifiIpInt shr 24 and 0xff,
          )
          wifiHosts.add(wifiIp)
        }
      }
      val ifaces = NetworkInterface.getNetworkInterfaces()
      if (ifaces != null) {
        for (iface in ifaces) {
          val name = iface.name ?: ""
          for (addr in iface.inetAddresses) {
            if (addr !is Inet4Address || addr.isLoopbackAddress || addr.isLinkLocalAddress) continue
            val host = addr.hostAddress ?: continue
            ifaceCandidates.add(
              InterfaceAddressCandidate(
                interfaceName = name,
                ipv4 = host,
                isUp = iface.isUp,
                isLoopback = iface.isLoopback,
              ),
            )
          }
        }
      }
    } catch (_: Exception) { }
    return selectLanAddresses(wifiHosts, ifaceCandidates, port)
  }
}

/**
 * NanoWSD subclass — accepts WebSocket upgrades on the configured
 * `wsPath` and serves the bundled Expo Web export for any other HTTP
 * request. The export ships as Android assets under `assets/lan-bundle/`
 * (staged by the `stageLanBundleAssets` Gradle task during APK build).
 * If the staging directory was empty at build time (web export wasn't
 * run), `assets/lan-bundle/` is missing and `serveHttp` returns a
 * friendly 404 instead — i.e. the LAN web-host capability lights up
 * iff `pnpm --filter @mahjong/client export-web` ran before
 * `eas build`.
 */
private class WSDServer(
  port: Int,
  private val wsPath: String,
  private val module: LanServerModule,
  private val assets: AssetManager,
) : NanoWSD(port) {
  @Volatile
  private var stopping = false
  private val currentClientSocket = ThreadLocal<Socket?>()

  fun markStopping() {
    stopping = true
  }

  fun isStopping(): Boolean = stopping

  /**
   * NanoWSD allocates the whole length a frame announces before it reads any of it, so one guest
   * can ask for more memory than the app has. That may only cost them their own connection, which
   * `run` closes on its way out.
   */
  override fun createClientHandler(finalAccept: Socket, inputStream: InputStream): ClientHandler =
    object : ClientHandler(inputStream, finalAccept) {
      override fun run() {
        currentClientSocket.set(finalAccept)
        try {
          super.run()
        } catch (_: OutOfMemoryError) {
        } finally {
          currentClientSocket.remove()
        }
      }
    }

  override fun isWebsocketRequested(session: IHTTPSession): Boolean =
    session.uri == wsPath && super.isWebsocketRequested(session)

  override fun openWebSocket(handshake: IHTTPSession): WebSocket {
    val id = UUID.randomUUID().toString()
    val query = handshake.queryParameterString ?: ""
    val rawSocket = currentClientSocket.get()
    return object : WebSocket(handshake) {
      private val managed = LanServerModule.ManagedSocket(
        id = id,
        ws = this,
        rawSocket = rawSocket,
        onBroken = { brokenId, sock -> module.onWriterBroken(brokenId, sock) },
      )

      private fun handleClosed() {
        val removed = module.removeIfRegistered(id, managed)
        managed.abortTransport()
        if (removed) {
          module.emitClose(id)
        }
      }

      override fun onOpen() {
        if (!module.tryRegisterConnection(id, query, managed) { this@WSDServer.isStopping() }) {
          try {
            close(WebSocketFrame.CloseCode.PolicyViolation, "server at connection capacity", false)
          } catch (_: IOException) {
            // Socket already closing.
          }
          managed.abortTransport()
          return
        }
        if (!module.isConnectionRegistered(id, managed)) {
          managed.abortTransport()
          return
        }
        managed.startWriter()
      }

      override fun onMessage(message: WebSocketFrame) {
        if (!module.isConnectionRegistered(id, managed)) return
        val payloadBytes: ByteArray? = message.binaryPayload
        if (payloadBytes != null && payloadBytes.size > LanServerModule.MAX_WS_MESSAGE_BYTES) {
          if (module.removeIfRegistered(id, managed)) {
            managed.requestClose(WebSocketFrame.CloseCode.MessageTooBig, "message exceeds size limit")
            module.emitClose(id)
          }
          return
        }
        val text = message.textPayload ?: return
        if (text.toByteArray(Charsets.UTF_8).size > LanServerModule.MAX_WS_MESSAGE_BYTES) {
          if (module.removeIfRegistered(id, managed)) {
            managed.requestClose(WebSocketFrame.CloseCode.MessageTooBig, "message exceeds size limit")
            module.emitClose(id)
          }
          return
        }
        module.emitMessage(id, text)
      }

      override fun onClose(code: WebSocketFrame.CloseCode, reason: String, initiatedByRemote: Boolean) {
        handleClosed()
      }

      override fun onPong(pong: WebSocketFrame) { /* keepalive */ }

      override fun onException(exception: IOException) {
        handleClosed()
      }
    }
  }

  override fun serveHttp(session: IHTTPSession): Response {
    if (session.uri == wsPath) {
      // Non-upgrade HTTP requests to `wsPath` reach here because
      // `isWebsocketRequested` only accepts upgrades on `wsPath`;
      // delegate to NanoHTTPD rather than serving `index.html`.
      return super.serveHttp(session)
    }
    return serveBundleAsset(session.uri, session.headers["range"])
  }

  /**
   * Look the request up under `assets/lan-bundle/`. Returns the file
   * with a guessed MIME type if it exists; on miss, falls back to
   * `index.html` (so deep-linked Expo Router routes resolve to the
   * SPA shell), and finally to a plain-text 404 if no bundle was
   * staged into the APK at all.
   */
  private fun serveBundleAsset(rawUri: String, rangeHeader: String?): Response {
    val cleaned = sanitizeRequestPath(rawUri)
    val candidate = if (cleaned.isEmpty() || cleaned.endsWith("/")) {
      "${BUNDLE_ROOT}/${cleaned.trimEnd('/')}/index.html".replace("//", "/")
    } else {
      "$BUNDLE_ROOT/$cleaned"
    }

    val direct = openAsset(candidate)
    if (direct != null) return assetResponse(candidate, direct, rangeHeader)

    // Static export ships HTML files alongside the path, not under it
    // (Expo Router writes `/match.html` for the `/match` route, etc.).
    if (!cleaned.contains('.')) {
      val htmlForRoute = "$BUNDLE_ROOT/${cleaned.ifEmpty { "index" }}.html"
      val routed = openAsset(htmlForRoute)
      if (routed != null) return assetResponse(htmlForRoute, routed, rangeHeader)

      // SPA fallback: serve the root index.html so client-side routing
      // can take over.
      val fallback = openAsset("$BUNDLE_ROOT/index.html")
      if (fallback != null) return assetResponse("$BUNDLE_ROOT/index.html", fallback, rangeHeader)
    }

    return newFixedLengthResponse(
      Response.Status.NOT_FOUND,
      "text/plain",
      "Not found. LAN bundle missing — run `pnpm --filter @mahjong/client export-web` " +
        "before `eas build` so the host can serve the web client to browser guests.",
    )
  }

  private fun openAsset(path: String): InputStream? = try {
    assets.open(path)
  } catch (_: IOException) {
    null
  }

  /**
   * Defend the asset lookup against `..` traversal and stray query
   * strings. Anything unsafe collapses to an empty path, which
   * resolves to `index.html`.
   */
  private fun sanitizeRequestPath(raw: String): String {
    val noQuery = raw.substringBefore('?').substringBefore('#')
    val trimmed = noQuery.trimStart('/')
    if (trimmed.contains("..")) return ""
    return trimmed
  }

  private fun applyAssetHeaders(response: Response, assetPath: String) {
    response.addHeader("Accept-Ranges", "bytes")
    // Long-cache the hashed `_expo/static/...` files Expo emits;
    // everything else (HTML / sitemap / not-found) stays fresh.
    if (assetPath.contains("/_expo/static/") || assetPath.contains("/assets/")) {
      response.addHeader("Cache-Control", "public, max-age=31536000, immutable")
    } else {
      response.addHeader("Cache-Control", "no-cache")
    }
  }

  /**
   * Parse a single RFC 9110 byte-range (`Range: bytes=start-end`, `bytes=start-`,
   * or suffix `bytes=-length`) against `total` bytes. Returns:
   *  - `Pair(start, end)` (inclusive, clamped to `total - 1`) for a valid satisfiable range
   *  - `Pair(-1, -1)` when the range is syntactically invalid or unsatisfiable (`416`)
   *  - `null` when the header uses a non-bytes unit or multi-range (fall back to `200 OK`)
   */
  private fun parseSingleByteRange(rangeHeader: String, total: Int): Pair<Int, Int>? {
    val trimmed = rangeHeader.trim()
    if (!trimmed.startsWith("bytes=", ignoreCase = true)) return null
    val spec = trimmed.substring(6).trim()
    if (spec.isEmpty() || spec.contains(',')) return null
    if (total <= 0) return Pair(-1, -1)

    val dash = spec.indexOf('-')
    if (dash < 0) return Pair(-1, -1)
    val startStr = spec.substring(0, dash).trim()
    val endStr = spec.substring(dash + 1).trim()

    if (startStr.isEmpty()) {
      // Suffix byte-range: `bytes=-N` -> last N bytes (clamped to file size).
      val suffix = endStr.toLongOrNull() ?: return Pair(-1, -1)
      if (suffix <= 0L) return Pair(-1, -1)
      val clamped = minOf(suffix, total.toLong()).toInt()
      return Pair(total - clamped, total - 1)
    }

    val startLong = startStr.toLongOrNull() ?: return Pair(-1, -1)
    if (startLong < 0L || startLong >= total.toLong()) return Pair(-1, -1)
    val start = startLong.toInt()

    val end = if (endStr.isEmpty()) {
      total - 1
    } else {
      val endLong = endStr.toLongOrNull() ?: return Pair(-1, -1)
      if (endLong < startLong) return Pair(-1, -1)
      minOf(endLong, (total - 1).toLong()).toInt()
    }
    return Pair(start, end)
  }

  private fun assetResponse(assetPath: String, stream: InputStream, rangeHeader: String?): Response {
    val mime = mimeFor(assetPath)
    if (rangeHeader != null) {
      val bytes = stream.use { it.readBytes() }
      val total = bytes.size
      val parsed = parseSingleByteRange(rangeHeader, total)
      if (parsed != null) {
        val (start, end) = parsed
        if (start < 0) {
          val rejected = newFixedLengthResponse(
            Response.Status.RANGE_NOT_SATISFIABLE,
            "text/plain",
            "",
          )
          rejected.addHeader("Accept-Ranges", "bytes")
          rejected.addHeader("Content-Range", "bytes */$total")
          return rejected
        }
        val length = end - start + 1
        val partial = newFixedLengthResponse(
          Response.Status.PARTIAL_CONTENT,
          mime,
          ByteArrayInputStream(bytes, start, length),
          length.toLong(),
        )
        partial.addHeader("Content-Range", "bytes $start-$end/$total")
        applyAssetHeaders(partial, assetPath)
        return partial
      }
      val full = newFixedLengthResponse(
        Response.Status.OK,
        mime,
        ByteArrayInputStream(bytes),
        total.toLong(),
      )
      applyAssetHeaders(full, assetPath)
      return full
    }

    val response = newChunkedResponse(Response.Status.OK, mime, stream)
    applyAssetHeaders(response, assetPath)
    return response
  }

  private fun mimeFor(path: String): String {
    val lower = path.lowercase()
    return when {
      lower.endsWith(".html") -> "text/html; charset=utf-8"
      lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript; charset=utf-8"
      lower.endsWith(".css") -> "text/css; charset=utf-8"
      lower.endsWith(".json") -> "application/json; charset=utf-8"
      lower.endsWith(".svg") -> "image/svg+xml"
      lower.endsWith(".png") -> "image/png"
      lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
      lower.endsWith(".gif") -> "image/gif"
      lower.endsWith(".webp") -> "image/webp"
      lower.endsWith(".ico") -> "image/x-icon"
      lower.endsWith(".woff") -> "font/woff"
      lower.endsWith(".woff2") -> "font/woff2"
      lower.endsWith(".ttf") -> "font/ttf"
      lower.endsWith(".otf") -> "font/otf"
      lower.endsWith(".mp3") -> "audio/mpeg"
      lower.endsWith(".wav") -> "audio/wav"
      lower.endsWith(".ogg") -> "audio/ogg"
      lower.endsWith(".m4a") -> "audio/mp4"
      lower.endsWith(".webmanifest") -> "application/manifest+json"
      lower.endsWith(".txt") -> "text/plain; charset=utf-8"
      else -> "application/octet-stream"
    }
  }

  companion object {
    private const val BUNDLE_ROOT = "lan-bundle"
  }
}
