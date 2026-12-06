import type { NextConfig } from "next";
import { optimizedImageHosts } from "./src/lib/imageHosts";

const imageHosts = optimizedImageHosts(process.env.R2_PUBLIC_DOMAIN);

// Sent with every response. The site is never shown inside another site's frame (clickjacking),
// browsers must not guess file types, and features the site does not use are switched off.
// USB stays allowed for the POS receipt printer; payment features are left to Razorpay's checkout.
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), browsing-topics=(), usb=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Lets client components tell which images the optimizer accepts (see canOptimizeImage).
  env: { NEXT_PUBLIC_IMAGE_HOSTS: imageHosts.join(",") },
  images: {
    remotePatterns: imageHosts.map((hostname) => ({ protocol: "https" as const, hostname, pathname: "/**" })),
  },
  async rewrites() {
    return [
      {
        source: "/home",
        destination: "/",
      },
      {
        source: "/now-showing",
        destination: "/",
      },
      {
        source: "/coming-soon",
        destination: "/",
      },
      {
        source: "/features",
        destination: "/",
      },
      {
        source: "/about",
        destination: "/",
      },
      {
        source: "/gallery",
        destination: "/",
      },
      {
        source: "/contact",
        destination: "/",
      },
    ];
  },
};

export default nextConfig;
