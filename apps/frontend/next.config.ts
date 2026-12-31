import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  reactCompiler: true,
  output: "export",
  pageExtensions: ["next.tsx", "next.ts"],
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    ...(isDev ? { proxyTimeout: 300_000 } : {}),
  },
  ...(isDev
    ? {
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination: "http://127.0.0.1:4000/api/:path*",
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;
