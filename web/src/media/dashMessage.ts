import type { PlaybackError } from "./playback";

export function dashMessage(error: PlaybackError) {
  return {
    auth: "세션이 만료되었습니다. 다시 로그인하세요.",
    stale: "원본 또는 추가 화질이 변경되어 재생을 중지했습니다.",
    integrity: "추가 화질 검증에 실패해 재생을 중지했습니다.",
    limit: "재생 구간이 너무 큽니다.",
    network: "네트워크 연결을 확인하고 다시 시도하세요.",
    "missing-copy": "추가 화질이 삭제되었습니다. 원본을 다운로드하세요.",
    unsupported:
      "이 브라우저는 DASH와 HLS 재생을 지원하지 않습니다. 원본을 다운로드하세요.",
    media: "이 영상의 재생을 중지했습니다.",
  }[error.kind];
}
