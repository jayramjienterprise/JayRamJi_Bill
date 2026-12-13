import type { NextConfig } from "next";
import { buildSecurityHeaders } from "./src/lib/security/csp";

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: buildSecurityHeaders(),
      },
    ];
  },
};

export default nextConfig;
