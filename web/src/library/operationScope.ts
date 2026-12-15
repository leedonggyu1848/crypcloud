// User cancellation still reports unconfirmed moves. A lock discards the
// result even if the user had already cancelled the same request.
const discarded = new WeakSet<AbortSignal>();

export function discardOperation(controller: AbortController) {
  discarded.add(controller.signal);
  controller.abort();
}

export function operationDiscarded(signal: AbortSignal) {
  return discarded.has(signal);
}
