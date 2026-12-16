let activeDownload:
  { url: string; timer: ReturnType<typeof setTimeout> } | undefined;

function releaseDownload() {
  if (!activeDownload) return;
  clearTimeout(activeDownload.timer);
  URL.revokeObjectURL(activeDownload.url);
  activeDownload = undefined;
}

export function download(blob: Blob, name: string) {
  // Give the save dialog time to open, retaining at most one download per tab.
  releaseDownload();
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  activeDownload = { url, timer: setTimeout(releaseDownload, 30000) };
  a.href = url;
  a.download = name;
  a.click();
}
export async function sha(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
