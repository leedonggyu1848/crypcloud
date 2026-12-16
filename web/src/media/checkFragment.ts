import { verifyFrame } from "./verifyFrame";
import {
  BlobSource,
  EncodedPacketSink,
  Input,
  MP4,
  type InputAudioTrack,
  type InputVideoTrack,
} from "mediabunny";
import { keyframeIntervalUs } from "./renditions";
const interval = keyframeIntervalUs / 1e6;
function requireTime(condition: boolean) {
  if (!condition) throw Error("영상 또는 오디오 구간 불일치");
}
async function checkVideo(video: InputVideoTrack, start: number, end: number) {
  const sink = new EncodedPacketSink(video);
  const first = await sink.getFirstPacket({ verifyKeyPackets: true });
  requireTime(first?.type === "key" && (await video.getCodec()) === "avc");
  if (start === 0 && first) await verifyFrame(video, first);
  let count = 0;
  for await (const packet of sink.packets()) {
    requireTime(
      packet.byteLength > 0 &&
        Math.abs(packet.timestamp - (start + count / 30)) <= 0.001,
    );
    count++;
  }
  requireTime(count === Math.ceil((end - start) * 30 - 1e-6));
}
async function checkAudio(
  audio: InputAudioTrack,
  previous: number,
  end: number,
) {
  requireTime((await audio.getCodec()) === "aac");
  const sink = new EncodedPacketSink(audio);
  let next = previous;
  for await (const packet of sink.packets()) {
    requireTime(
      packet.byteLength > 0 &&
        packet.duration > 0 &&
        Math.abs(packet.timestamp - next) < 0.001,
    );
    next = packet.timestamp + packet.duration;
  }
  // An AAC packet can straddle a cut. Keep its actual end as the next
  // expected timestamp, never round audio back to the four-second grid.
  requireTime(Math.abs(next - end) < 0.05);
  return next;
}
export function checkFragments(duration: number, hasAudio: boolean) {
  let init: Blob | undefined,
    expected = 0,
    audioEnd = 0;
  return async (data: ArrayBuffer, index: number) => {
    requireTime(index === expected++ && data.byteLength > 0);
    if (!index) {
      init = new Blob([data]);
      return;
    }
    if (!init) throw Error("초기화 조각 누락");
    const input = new Input({
      formats: [MP4],
      source: new BlobSource(new Blob([init, data])),
    });
    try {
      const video = await input.getPrimaryVideoTrack();
      const audio = await input.getPrimaryAudioTrack();
      if (!video || !!audio !== hasAudio) throw Error("영상 트랙 누락");
      const start = (index - 1) * interval,
        end = Math.min(index * interval, duration);
      await checkVideo(video, start, end);
      if (audio) audioEnd = await checkAudio(audio, audioEnd, end);
    } finally {
      input.dispose();
    }
  };
}
