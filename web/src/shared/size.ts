export function size(bytes: number) {
  const scale = Math.min(
    4,
    Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)),
  );
  return (
    +(bytes / 1024 ** scale).toFixed(1) +
    " " +
    ["B", "KiB", "MiB", "GiB", "TiB"][scale]
  );
}
