import { MAX_PART_BYTES } from "./playback";

export const FORWARD_BUFFER_BYTES = 64 * 1024 * 1024;

// A queued range fits when one more maximum-size part still fits the limit.
export function hasForwardRoom(queuedBytes: number) {
  return queuedBytes + MAX_PART_BYTES <= FORWARD_BUFFER_BYTES;
}
