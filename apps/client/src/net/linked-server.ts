import { isLanHostname } from './origin';

/** The `?serverUrl=` of the page's current address, if we may use it. */
function serverInAddress(): string | null {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') return null;
  const server = new URLSearchParams(window.location.search).get('serverUrl');
  if (!server) return null;
  try {
    const { hostname } = new URL(server);
    const local = ['localhost', '127.0.0.1'].includes(hostname) || isLanHostname(hostname);
    return local ? server : null;
  } catch {
    return null;
  }
}

let linked = serverInAddress();

/**
 * The server that the link to this page asked for with `?serverUrl=`, if it is
 * on this machine or its network. Any other could be a stranger's, and the
 * server in use learns the player's id. Kept until the page closes: the address
 * loses it on the way to another page, where a reconnect still needs it.
 */
export function linkedServer(): string | null {
  linked = serverInAddress() ?? linked;
  return linked;
}
