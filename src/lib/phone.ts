// Indian mobile numbers, shared by checkout (client and server) and staff screens.

/** Normalises user input to 10 digits, or "" when empty. Returns null when it is not a valid mobile. */
export function normalizeIndianMobile(value: string): string | null {
  const digits = value.replace(/[\s()-]/g, "").replace(/^(?:\+?91|0)(?=\d{10}$)/, "");
  if (!digits) return "";
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function formatIndianMobile(digits: string) {
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}
