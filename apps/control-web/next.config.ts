import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  images: {
    unoptimized: true,
    remotePatterns: [],
  },
  // The routes under /ask set their own headers. "same-origin" and not "no-referrer": the page's requests must carry their Origin.
  headers: async () => ["/ask", "/overview", "/planes/:name", "/harnesses/:name"].map((source) => ({
    source,
    headers: [
      { key: "content-security-policy", value: "frame-ancestors 'none'" },
      { key: "x-frame-options", value: "DENY" },
      { key: "x-content-type-options", value: "nosniff" },
      { key: "referrer-policy", value: "same-origin" },
    ],
  })),
  // The packet runner executes strict `tsc --noEmit` immediately before tests
  // and this build. Avoid a second compiler pass in the same bounded CI job.
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default config;
