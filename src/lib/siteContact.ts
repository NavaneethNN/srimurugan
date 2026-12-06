// Public contact details and social links. They come from environment variables, so the cinema
// can fill them in on Vercel without a code change; anything not set is simply not shown, never a
// placeholder. NEXT_PUBLIC_* values are fixed into the page when the site is built.

export type SocialNetwork = "instagram" | "facebook" | "youtube";

export type SiteContact = {
  phone: { display: string; href: string } | null;
  email: string | null;
  social: { network: SocialNetwork; label: string; url: string }[];
};

type ContactEnv = {
  phone?: string;
  email?: string;
  instagram?: string;
  facebook?: string;
  youtube?: string;
};

const SOCIAL: { network: SocialNetwork; label: string; hosts: string[] }[] = [
  { network: "instagram", label: "Instagram", hosts: ["instagram.com"] },
  { network: "facebook", label: "Facebook", hosts: ["facebook.com", "fb.com"] },
  { network: "youtube", label: "YouTube", hosts: ["youtube.com", "youtu.be"] },
];

function phone(value: string | undefined) {
  const display = value?.trim();
  if (!display) return null;
  const digits = display.replace(/[\s()-]/g, "");
  if (!/^\+?\d{8,13}$/.test(digits)) return null;
  // Indian numbers without a country code are dialled with +91.
  const international = digits.startsWith("+") ? digits : `+91${digits.replace(/^0/, "")}`;
  return { display, href: `tel:${international}` };
}

function socialUrl(value: string | undefined, hosts: string[]) {
  try {
    const url = new URL(value?.trim() ?? "");
    const host = url.hostname.replace(/^(www|m)\./, "");
    return url.protocol === "https:" && hosts.includes(host) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function parseSiteContact(env: ContactEnv): SiteContact {
  const email = env.email?.trim() ?? "";
  return {
    phone: phone(env.phone),
    email: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null,
    social: SOCIAL.flatMap(({ network, label, hosts }) => {
      const url = socialUrl(env[network], hosts);
      return url ? [{ network, label, url }] : [];
    }),
  };
}

/** This site's contact details. Each variable must be written out in full for Next.js to inline it. */
export const siteContact = parseSiteContact({
  phone: process.env.NEXT_PUBLIC_CONTACT_PHONE,
  email: process.env.NEXT_PUBLIC_CONTACT_EMAIL,
  instagram: process.env.NEXT_PUBLIC_INSTAGRAM_URL,
  facebook: process.env.NEXT_PUBLIC_FACEBOOK_URL,
  youtube: process.env.NEXT_PUBLIC_YOUTUBE_URL,
});
