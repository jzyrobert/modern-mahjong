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
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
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
  // Map<connectionId, WebSocket> so JS-side `send({ id, data })` can
  // route to the right open socket. ConcurrentHashMap + `socketsLock`
  // guard atomic capacity checks and paired `pingThreads` cleanup across
  // NanoWSD reader threads and Expo module worker threads.
  private val sockets = ConcurrentHashMap<String, WebSocket>()
  private val pingThreads = ConcurrentHashMap<String, Thread>()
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
      val sock = sockets[id]
        ?: throw IllegalStateException("send: connection $id not open")
      sock.send(data)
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
      val sock: WebSocket?
      val pingThread: Thread?
      synchronized(socketsLock) {
        sock = sockets.remove(id)
        pingThread = pingThreads.remove(id)
      }
      pingThread?.interrupt()
      if (sock == null) return@AsyncFunction
      try {
        sock.close(NanoWSD.WebSocketFrame.CloseCode.NormalClosure, "evicted", false)
      } catch (_: IOException) {
        // Already torn down — nothing to do.
      }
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
   * the caller can close the connection cleanly without spawning a ping thread
   * or emitting JS events.
   */
  internal fun tryRegisterConnection(
    id: String,
    query: String,
    sock: WebSocket,
    isOwnerStopping: () -> Boolean,
  ): Boolean {
    val admitted = synchronized(socketsLock) {
      if (isOwnerStopping() || sockets.size >= MAX_LAN_SOCKETS) {
        false
      } else {
        sockets[id] = sock
        true
      }
    }
    if (!admitted) return false
    try {
      sendEvent("connection", mapOf("id" to id, "query" to query))
    } catch (e: Exception) {
      removeIfRegistered(id)
      throw e
    }
    return true
  }

  internal fun isConnectionRegistered(id: String): Boolean =
    synchronized(socketsLock) { sockets.containsKey(id) }

  /**
   * Atomically remove [id] from the registered socket map and interrupt any
   * paired keepalive thread. Returns `true` iff [id] was registered and removed
   * by this call, guaranteeing every admitted socket frees its capacity slot
   * and emits `"close"` at most once even if `onClose`/`onException` races
   * before `onOpen()` finishes.
   */
  internal fun removeIfRegistered(id: String): Boolean {
    val removed: Boolean
    val pingThread: Thread?
    synchronized(socketsLock) {
      removed = sockets.remove(id) != null
      pingThread = pingThreads.remove(id)
    }
    pingThread?.interrupt()
    return removed
  }

  internal fun registerPingThread(id: String, pingThread: Thread) {
    val stillOpen = synchronized(socketsLock) {
      if (sockets.containsKey(id)) {
        pingThreads[id] = pingThread
        true
      } else {
        false
      }
    }
    if (!stillOpen) {
      pingThread.interrupt()
    }
  }

  internal fun emitMessage(id: String, data: String) {
    sendEvent("message", mapOf("id" to id, "data" to data))
  }

  internal fun emitClose(id: String) {
    sendEvent("close", mapOf("id" to id))
  }

  private fun drainAndCloseSockets(stoppingServer: WSDServer? = null) {
    val threadsToStop: List<Thread>
    val socketsToClose: List<WebSocket>
    synchronized(socketsLock) {
      stoppingServer?.markStopping()
      threadsToStop = pingThreads.values.toList()
      pingThreads.clear()
      socketsToClose = sockets.values.toList()
      sockets.clear()
    }
    for (t in threadsToStop) {
      t.interrupt()
    }
    for (sock in socketsToClose) {
      try {
        sock.close(NanoWSD.WebSocketFrame.CloseCode.GoingAway, "server stopping", false)
      } catch (_: IOException) {
        // Already closed.
      }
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

  companion object {
    private const val SERVICE_TYPE = "_modernmahjong._tcp."

    /** Longest silence on a socket before NanoHTTPD drops it, WebSockets included. */
    private const val READ_TIMEOUT_MS = 20_000

    /** Hard cap on inbound WebSocket frame size (64 KiB) before crossing the RN JSI bridge. */
    internal const val MAX_WS_MESSAGE_BYTES = 64 * 1024

    /** Hard cap on concurrent LAN WebSocket connections per host process. */
    internal const val MAX_LAN_SOCKETS = 32
  }

  /**
   * Discover all routable IPv4 addresses for LAN hosting. Prefer the
   * active Wi-Fi network's `LinkProperties` on API 23+ (replaces
   * deprecated `WifiManager.connectionInfo.ipAddress`, which returns 0
   * on Android 12+ without location permissions and avoids selecting
   * VPN / cellular interfaces ahead of Wi-Fi).
   */
  private fun lanAddresses(context: Context, port: Int): List<String> {
    val out = mutableListOf<String>()
    fun addUnique(host: String) {
      val candidate = "http://$host:$port"
      if (!out.contains(candidate)) out.add(candidate)
    }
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
            for (linkAddr in props.linkAddresses) {
              val addr = linkAddr.address
              if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                addr.hostAddress?.let(::addUnique)
              }
            }
          }
        }
      }
      if (out.isEmpty() && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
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
          addUnique(wifiIp)
        }
      }
      val ifaces = NetworkInterface.getNetworkInterfaces() ?: return out
      val fallback = mutableListOf<String>()
      for (iface in ifaces) {
        if (iface.isLoopback || !iface.isUp) continue
        val name = iface.name.lowercase()
        val deprioritized = name.startsWith("tun") || name.startsWith("rmnet") || name.startsWith("ppp")
        for (addr in iface.inetAddresses) {
          if (addr !is Inet4Address || addr.isLoopbackAddress || addr.isLinkLocalAddress) continue
          val host = addr.hostAddress ?: continue
          if (deprioritized) fallback.add(host) else addUnique(host)
        }
      }
      for (host in fallback) addUnique(host)
    } catch (_: Exception) { }
    return out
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
        try {
          super.run()
        } catch (_: OutOfMemoryError) {
        }
      }
    }

  override fun openWebSocket(handshake: IHTTPSession): WebSocket {
    val id = UUID.randomUUID().toString()
    val query = handshake.queryParameterString ?: ""
    return object : WebSocket(handshake) {
      @Volatile
      private var pingThread: Thread? = null

      private fun stopPingThread() {
        val t = pingThread
        pingThread = null
        t?.interrupt()
      }

      private fun handleClosed() {
        stopPingThread()
        if (module.removeIfRegistered(id)) {
          module.emitClose(id)
        }
      }

      override fun onOpen() {
        if (!module.tryRegisterConnection(id, query, this) { this@WSDServer.isStopping() }) {
          try {
            close(WebSocketFrame.CloseCode.PolicyViolation, "server at connection capacity", false)
          } catch (_: IOException) {
            // Socket already closing.
          }
          return
        }
        if (!module.isConnectionRegistered(id)) return
        val t = keepAlive()
        pingThread = t
        module.registerPingThread(id, t)
      }

      /**
       * A player who is thinking sends nothing, but every WebSocket client answers pings by
       * itself. The answers hold off the read timeout, so it only drops guests who are gone.
       */
      private fun keepAlive(): Thread = thread(isDaemon = true, name = "lan-ping-$id") {
        try {
          while (isOpen && !Thread.currentThread().isInterrupted) {
            Thread.sleep(PING_EVERY_MS)
            if (!isOpen || Thread.currentThread().isInterrupted) break
            ping(ByteArray(0))
          }
        } catch (_: InterruptedException) {
          // Interrupted cleanly on close or server stop.
          Thread.currentThread().interrupt()
        } catch (_: IOException) {
          // The socket closed; its reader reports that.
        }
      }

      override fun onMessage(message: WebSocketFrame) {
        if (!module.isConnectionRegistered(id)) return
        val payloadBytes: ByteArray? = message.binaryPayload
        if (payloadBytes != null && payloadBytes.size > LanServerModule.MAX_WS_MESSAGE_BYTES) {
          try {
            close(WebSocketFrame.CloseCode.MessageTooBig, "message exceeds size limit", false)
          } catch (_: IOException) {
            // Socket already closing.
          }
          return
        }
        val text = message.textPayload ?: return
        if (text.toByteArray(Charsets.UTF_8).size > LanServerModule.MAX_WS_MESSAGE_BYTES) {
          try {
            close(WebSocketFrame.CloseCode.MessageTooBig, "message exceeds size limit", false)
          } catch (_: IOException) {
            // Socket already closing.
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
      // NanoWSD handles the upgrade; fall back to the parent which
      // either upgrades or rejects with 400.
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
    private const val PING_EVERY_MS = 5_000L
  }
}
