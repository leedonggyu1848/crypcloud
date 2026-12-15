export function autoScrollStep(
  clientY: number,
  viewportHeight: number,
  edge = 64,
  maxStep = 18,
) {
  if (viewportHeight <= 0 || edge <= 0 || maxStep <= 0) return 0;
  const zone = Math.min(edge, viewportHeight / 4);
  if (clientY >= 0 && clientY < zone)
    return -Math.max(1, Math.ceil(((zone - clientY) / zone) * maxStep));
  const bottomStart = viewportHeight - zone;
  if (clientY <= viewportHeight && clientY > bottomStart)
    return Math.max(1, Math.ceil(((clientY - bottomStart) / zone) * maxStep));
  return 0;
}
