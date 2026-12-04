import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  typedRoutes: true,
  outputFileTracingIncludes: {
    "/api/v1/coffee-qr": ["./src/modules/admin/coffee-promptpay.jpg"],
  },
};

export default nextConfig;
