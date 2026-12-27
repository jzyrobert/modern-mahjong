import { connect } from 'node:net';

/**
 * An idle LAN guest, for `android-lan-host-smoke.sh`:
 *
 *   node lan-guest-probe.mjs <port> <idle seconds>
 *
 * Loads the web client from the host, opens a WebSocket and says nothing for a
 * while, like a player who is thinking. Another guest meanwhile announces a
 * message larger than the phone's memory. Reports whether the host still answers
 * after that, and stays until the host leaves. Exits 0 if the host says so.
 */
const [port, idleSeconds] = process.argv.slice(2);
const TIMEOUT_MS = 10_000;
/** The script on the other side has to find and tap a button first. */
const LEAVE_TIMEOUT_MS = 90_000;

async function load(path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${body.slice(0, 200)}`);
  return body;
}

const entry = (await load('/')).match(/\/_expo\/static\/js\/[^"]+/);
if (!entry) throw new Error('The host does not serve the web client');
await load(entry[0]);

const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
const opened = Date.now();
const dropped = new Promise((_, reject) => {
  socket.addEventListener('close', () =>
    reject(new Error(`The host dropped the guest after ${Date.now() - opened} ms`)),
  );
});

/** The next message that `wanted` accepts, before the socket closes or `ms` pass. */
function hear(wanted, ms) {
  const heard = new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error(`The host said nothing for ${ms} ms`)), ms).unref();
    socket.addEventListener('message', ({ data }) => {
      if (wanted(JSON.parse(data))) resolve(data);
    });
  });
  return Promise.race([heard, dropped]);
}

/** Resolves once the host hangs up on a guest whose first frame claims to be 2 GB long. */
function announceTooMuch() {
  return new Promise((resolve, reject) => {
    const rogue = connect(port, '127.0.0.1');
    rogue.write(
      [
        'GET /ws HTTP/1.1',
        'Host: 127.0.0.1',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Version: 13',
        'Sec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==',
        '\r\n',
      ].join('\r\n'),
    );
    // A masked text frame with a 64-bit length of 0x7fffffff, and no payload.
    const header = [0x81, 0xff, 0, 0, 0, 0, 0x7f, 0xff, 0xff, 0xff, 0, 0, 0, 0];
    rogue.once('data', () => rogue.write(Buffer.from(header)));
    rogue.on('error', () => {}); // A reset is one way to hang up.
    rogue.once('close', resolve);
    rogue.setTimeout(TIMEOUT_MS, () => reject(new Error('The host kept the oversized guest')));
  });
}

await Promise.race([announceTooMuch(), dropped]);
await Promise.race([new Promise((resolve) => setTimeout(resolve, idleSeconds * 1000)), dropped]);
const answer = hear(() => true, TIMEOUT_MS);
socket.send(JSON.stringify({ t: 'ping' }));
console.log(`Still connected after ${idleSeconds} s of silence; the host answered ${await answer}`);

await hear(({ code }) => code === 'HOST_LEFT', LEAVE_TIMEOUT_MS);
console.log('The host said it was leaving');
process.exit(0);
