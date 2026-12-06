// Which remote images the Next.js image optimizer may fetch. Allowing every host would make
// /_next/image an open proxy: anyone could have the server download and resize images from any
// site. So only the ticketing CDNs that host posters and our own media bucket are optimized; any
// other image URL an admin enters is loaded by the browser directly (unoptimized).

export const TICKETING_IMAGE_HOSTS = ["cdn.district.in", "assets-in.bmscdn.com"];

/** The host name of a URL or bare domain ("media.example.com"), or null if it is not valid. */
export function hostOf(value: string | undefined | null) {
  const text = value?.trim();
  if (!text) return null;
  try {
    return new URL(text.includes("://") ? text : `https://${text}`).hostname || null;
  } catch {
    return null;
  }
}

/** Hosts for next.config's images.remotePatterns: the ticketing CDNs and the R2 public domain. */
export function optimizedImageHosts(r2PublicDomain: string | undefined) {
  const r2 = hostOf(r2PublicDomain);
  return r2 && !TICKETING_IMAGE_HOSTS.includes(r2) ? [...TICKETING_IMAGE_HOSTS, r2] : [...TICKETING_IMAGE_HOSTS];
}

/**
 * Whether next/image may optimize `src`: site files ("/food/x.jpg") and https images on an allowed
 * host. Pass the result negated as `unoptimized`. The host list is fixed at build time by
 * next.config (NEXT_PUBLIC_IMAGE_HOSTS), so this works in client components too.
 */
export function canOptimizeImage(src: string, hosts: string[] = (process.env.NEXT_PUBLIC_IMAGE_HOSTS || TICKETING_IMAGE_HOSTS.join(",")).split(",")) {
  if (src.startsWith("/") && !src.startsWith("//")) return true;
  try {
    const url = new URL(src);
    return url.protocol === "https:" && hosts.includes(url.hostname);
  } catch {
    return false;
  }
}
