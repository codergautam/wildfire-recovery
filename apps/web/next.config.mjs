import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
// The Sim key lives only in the backend (wildfire-console/server.mjs); the browser talks to it through this proxy.
const API = process.env.WILDFIRE_API || "http://localhost:4318";

/** @type {import("next").NextConfig} */
const nextConfig = {
  transpilePackages: ["@pixel3d/ui"],
  outputFileTracingRoot: root,
  turbopack: { root },
  devIndicators: false,
  allowedDevOrigins: ["wildfire.codergaut.am"],
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API}/api/:path*` }];
  },
};
export default nextConfig;
