/**
 * An idle LAN guest, for `android-lan-host-smoke.sh`:
 *
 *   node lan-guest-probe.mjs <port> <idle seconds>
 *
 * Loads the web client from the host, opens a WebSocket and says nothing for a
 * while, like a player who is thinking. Exits 0 if the host still answers then.
 */
const [port, idleSeconds] = process.argv.slice(2);
const TIMEOUT_MS = 10_000;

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
const heard = [];
socket.addEventListener('message', ({ data }) => heard.push(data));
const dropped = new Promise((_, reject) => {
  const fail = (what) => () => reject(new Error(`${what} after ${Date.now() - opened} ms`));
  socket.addEventListener('close', fail('The host dropped the guest'));
  setTimeout(fail('The host did not answer'), idleSeconds * 1000 + TIMEOUT_MS).unref();
});

const stayed = new Promise((resolve) => {
  setTimeout(() => {
    heard.length = 0;
    socket.addEventListener('message', resolve, { once: true });
    socket.send(JSON.stringify({ t: 'ping' }));
  }, idleSeconds * 1000);
});
await Promise.race([stayed, dropped]);
console.log(`Still connected after ${idleSeconds} s of silence; the host answered ${heard[0]}`);
process.exit(0);
