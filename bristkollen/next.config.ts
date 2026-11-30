import createMDX from "@next/mdx";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  pageExtensions: ["ts", "tsx", "mdx"],
  // Ingen cacheComponents: Cloudflare-adaptern (OpenNext) klarar det inte än – förfrågningar hänger sig i workerd.
  // Bilderna är små (högst 58 kB) och visas som de är – ingen bildtjänst behövs på Cloudflare.
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

const withMDX = createMDX();

export default withMDX(nextConfig);
