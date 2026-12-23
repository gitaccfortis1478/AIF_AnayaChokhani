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
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  env: {
    NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL: backend,
    NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL:
      process.env.NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL ?? rootEnv.NEXT_PUBLIC_MYSPACE_PUBLIC_FRONTEND_URL ?? "",
  },
};

export default nextConfig;
