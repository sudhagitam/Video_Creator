import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@supabase/supabase-js"],
  outputFileTracingRoot: process.cwd(),
};

export default nextConfig;
