const pad = (n: number) => String(n).padStart(2, "0");
export function clock(time: number) {
  const seconds = Math.floor(time);
  const hours = Math.floor(seconds / 3600);
  return (
    (hours ? hours + ":" : "") +
    pad(Math.floor(seconds / 60) % 60) +
    ":" +
    pad(seconds % 60)
  );
}
