import type { NextConfig } from "next";

const backendOrigin = process.env.BACKEND_ORIGIN ?? "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/endpoints",
        destination: new URL("/api/endpoints/", backendOrigin).href,
      },
      {
        source: "/api/endpoints/:id/requests",
        destination: new URL("/api/endpoints/:id/requests", backendOrigin).href,
      },
      {
        source: "/api/requests/:id",
        destination: new URL("/api/requests/:id", backendOrigin).href,
      },
      {
        source: "/api/requests/:id/replay",
        destination: new URL("/api/requests/:id/replay", backendOrigin).href,
      },
    ];
  },
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;
