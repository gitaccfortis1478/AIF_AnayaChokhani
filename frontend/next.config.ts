import type { NextConfig } from "next";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

function readRootEnv() {
  try {
    return parseEnv(readFileSync(resolve(process.cwd(), "../.env"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return {};
  }
}

const rootEnv = readRootEnv();
const backend = (process.env.NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL
  ?? rootEnv.NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL ?? "").replace(/\/$/, "");

const nextConfig: NextConfig = {
  // Keep the Google nonce, session and protected images on the browser's own origin.
  async rewrites() {
    return backend ? [{ source: "/api/:path*", destination: `${backend}/api/:path*` }] : [];
  },
  // Image generation can exceed the default 30-second proxy timeout.
  experimental: { proxyTimeout: 300_000 },
  env: {
    NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL: backend,
    NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL:
      process.env.NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL ?? rootEnv.NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL ?? "",
  },
};

export default nextConfig;
