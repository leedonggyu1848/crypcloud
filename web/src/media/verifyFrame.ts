import type { EncodedPacket, InputVideoTrack } from "mediabunny";

// A sync sample and an IDR header alone don't guarantee a decodable picture.
// Probe the muxed packet with its actual avcC before publishing a new copy.
export async function verifyFrame(
  video: InputVideoTrack,
  packet: EncodedPacket,
) {
  if (typeof VideoDecoder === "undefined") return;
  const config = await video.getDecoderConfig();
  if (!config) throw Error("영상 디코더 설정 누락");
  const software = {
    ...config,
    hardwareAcceleration: "prefer-software" as const,
  };
  if (!(await VideoDecoder.isConfigSupported(software)).supported) return;
  let decoded = false;
  let failure: DOMException | undefined;
  const decoder = new VideoDecoder({
    output(frame) {
      decoded = true;
      frame.close();
    },
    error(error) {
      failure = error;
    },
  });
  try {
    decoder.configure(software);
    decoder.decode(packet.toEncodedVideoChunk());
    await decoder.flush();
    if (!decoded) throw Error("첫 영상 프레임을 디코딩할 수 없습니다.");
  } catch (error) {
    throw failure ?? error;
  } finally {
    if (decoder.state !== "closed") decoder.close();
  }
}
