// In static deployments this is the public FastAPI origin, set at build time.
export const API_BASE = (process.env.NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL ?? "").replace(/\/$/, "");
