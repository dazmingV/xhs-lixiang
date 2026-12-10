import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep the project's AGENTS.md under explicit project maintenance.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
