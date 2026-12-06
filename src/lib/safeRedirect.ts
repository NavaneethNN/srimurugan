/**
 * A path on this site to go to after signing in, or `fallback`. Only same-site paths are
 * accepted ("/admin/orders?status=all"); anything that could leave the site ("//evil.com",
 * "https://…", "/\\evil.com") or loop back to the sign-in page is replaced by the fallback.
 */
export function safeRedirectPath(value: string | null | undefined, fallback: string) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\u0000-\u001f]/.test(value)) return fallback;
  try {
    const base = "https://site.invalid";
    const url = new URL(value, base);
    if (url.origin !== base || url.pathname === "/admin/login") return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}
