export function projectImageSrc(value: string, apiBase: string) {
  return value.startsWith("/api/projects/") ? `${apiBase}${value}` : value;
}

export function blobToDataUrl(image: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(image);
  });
}

export async function projectImageDataUrl(value: string, apiBase: string, signal?: AbortSignal) {
  if (!value.startsWith("/api/projects/")) return value;
  const response = await fetch(projectImageSrc(value, apiBase), { credentials: "include", signal });
  if (!response.ok) throw new Error("Could not load the saved project image.");
  return blobToDataUrl(await response.blob());
}
