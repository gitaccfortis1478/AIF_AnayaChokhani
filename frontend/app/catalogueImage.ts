const API_BASE = (process.env.NEXT_PUBLIC_MYSPACE_PUBLIC_BACKEND_URL ?? "").replace(/\/$/, "");
const PLACEHOLDER = "/product-placeholder.svg";

export function catalogueImageUrl(path?: string | null): string {
  const filename = path?.match(/^\/?product-images\/([A-Za-z0-9_.-]+\.(?:jpe?g|png|webp))$/i)?.[1];
  if (!filename) return PLACEHOLDER;
  return API_BASE
    ? `${API_BASE}/api/catalogue/images/${encodeURIComponent(filename)}`
    : `/product-images/${filename}`;
}
