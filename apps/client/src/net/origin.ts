const PUBLIC_ORIGIN = 'https://modern-mahjong.pages.dev';

/** A private IPv4 address or an mDNS name, either of which only means a machine on this network. */
export function isLanHostname(hostname: string): boolean {
  return (
    /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(hostname) ||
    /\.local$/.test(hostname)
  );
}

/**
 * True when the page is being served from a private-range LAN IP — i.e.,
 * the user opened a host's QR URL in their browser. We use this to
 * default the lobby UX into "LAN guest" mode.
 */
export function isLanOrigin(): boolean {
  return typeof window !== 'undefined' && isLanHostname(window.location?.hostname ?? '');
}

/**
 * Where a link meant for other people points: this site, or the public one from
 * a native build or a page that a LAN host serves, which only its Wi-Fi can open.
 */
export function shareOrigin(explicit?: string): string {
  const here = typeof window === 'undefined' || isLanOrigin() ? undefined : window.location?.origin;
  const web = [explicit, here].find((url) => /^https?:\/\//i.test(url?.trim() ?? ''));
  return (web ?? PUBLIC_ORIGIN).trim().replace(/\/+$/, '');
}
