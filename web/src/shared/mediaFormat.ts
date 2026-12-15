export function isSupportedImageMime(mime: string) {
  return /^image\/(png|webp|jpeg|avif|gif)$/.test(mime);
}

export function isVideoMime(mime: string) {
  return mime.startsWith("video/");
}

export function isVideoFormat(mime: string, name: string) {
  return isVideoMime(mime) || /\.(mp4|mov|m4v|webm|mkv)$/i.test(name);
}
