import type { NextConfig } from "next";

const backend = process.env.MOVEKOCHI_API_ORIGIN ?? "http://127.0.0.1:8000";
const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
};
export default config;
