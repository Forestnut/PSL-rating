/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@facelab/domain", "@facelab/ai"],
  allowedDevOrigins: ["*.e2b.app", "*.arena.ai", "localhost", "127.0.0.1"],
  experimental: { optimizePackageImports: ["lucide-react"] },
  eslint: { ignoreDuringBuilds: true },
  // The AI routes live in apps/api (NestJS). The browser keeps calling /api/ai/* on this origin.
  async rewrites() {
    const api = (process.env.FACELAB_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "");
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
};

export default nextConfig;
