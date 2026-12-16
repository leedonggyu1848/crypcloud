import type { Playback, PlaybackError, TransferSample } from "./playback";

export interface StreamEvents {
  onBuffered(sample: TransferSample, aheadSeconds: number): void;
  onSeek(): void;
}

export type StreamFactory = (
  playback: Playback,
  events: StreamEvents,
) => Stream;

export type Stream = ((
  video: HTMLVideoElement,
  start?: number,
  onFailure?: (error?: PlaybackError) => void,
) => () => void) & {
  preview: (seconds: number, signal: AbortSignal) => Promise<Blob>;
};
export type Source = Stream | string;

export const COPY_CHECK_MS = 4000;
