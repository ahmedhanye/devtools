import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

const envSiteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();
const rawSiteUrl =
  envSiteUrl !== undefined && envSiteUrl.length > 0
    ? envSiteUrl
    : "https://ahmedhanye.github.io/devtools";
const resolvedBasePath = new URL(rawSiteUrl).pathname.replace(/\/+$/, "");
const basePath = resolvedBasePath === "/" ? "" : resolvedBasePath;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  reactCompiler: true,
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  ...(basePath ? { basePath } : {}),
};

export default withMDX(nextConfig);
