/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@facelab/domain"],
  allowedDevOrigins: ["*.e2b.app", "*.arena.ai", "localhost", "127.0.0.1"],
  experimental: { optimizePackageImports: ["lucide-react"] },
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
