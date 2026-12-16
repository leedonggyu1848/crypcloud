export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Let the browser start the download, then release the blob before a batch
  // of large saves can exhaust the browser's in-memory storage.
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export async function sha(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
