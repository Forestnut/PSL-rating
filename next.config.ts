import type { NextConfig } from "next";

/**
 * Dev-server hosts that are allowed to reach the app. Arena runs the preview through a
 * proxied host, so we explicitly allow that origin family instead of disabling checks.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ["*.e2b.app", "*.arena.ai", "localhost", "127.0.0.1"],
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
