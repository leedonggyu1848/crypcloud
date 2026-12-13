# 기기 내 DASH 재생 설계 (#29)

[MPD 생성](web/src/media/dash.ts), [스트림 어댑터](web/src/media/dashStream.ts), [MSE 버퍼 관리](web/src/media/dashBuffer.ts)를 독립적으로 시험한다. Player와 Video는 이 변경에서 수정하지 않는다.

## 입력과 신뢰 경계

- #27의 loadRendition이 로그인 세션으로 사본을 열고 암호화된 메타데이터의 인증, 원본 버전과 사본 ID, 높이, 검증 목록을 확인한다. DASH는 이렇게 열린 같은 원본의 Playback만 받는다. 원본과 사본의 연결을 확인할 수 있는 곳은 loadRendition이며, DASH에 키, salt, 원격 URL이나 별도 시간표를 전달하지 않는다.
- #28의 Player에서 모듈 수준에 `const createStream = withDash(hlsStream)`을 선언하고 Player의 key에 원본 버전과 전송 방식을 포함한다. 이 동기 팩터리는 선택된 단일 사본을 사용한다. 여러 사본이 이미 열렸다면 `await dashStream(playbacks, selectedId, lifetimeSignal, events?)`로 정렬된 다중 화질 MPD에서 선택한 사본을 재생할 수 있다. 화질을 바꿀 때 이전 스트림을 정리하고 기존 재생 위치를 새 스트림에 넘긴다.
- 어댑터는 segment(0)으로 확인한 초기화 조각을 mp4box로 읽어 AVC와 선택적 AAC 코덱을 얻는다. 사본 용량과 재생 시간으로 평균 비트율(bps)을 추정한다. 이 값은 자동 화질 선택에 쓰지 않는다. #28의 정책은 onSeek와 현재 세대에서 검증 후 추가 완료한 네트워크 전송의 onBuffered만 받는다. 캐시 적중과 미리보기는 제외한다.
- 생성기는 오디오 코덱 일치와 모든 구간 경계를 검사한다. 키프레임 정렬은 #27 패키저의 책임이다. [DASH-IF 시간 모델](https://dashif.org/Guidelines-TimingModel/)에 따라 정적 단일 Period에 SegmentTemplate과 명시적 SegmentTimeline을 공유한다. 패키저가 기록한 소수점 여섯 자리 초를 정수 마이크로초로 변환한다. 반올림이 필요하거나 누적 정밀도가 손실되면 거부한다.
- 내부에서 생성한 MPD만 DOMParser로 읽어 템플릿과 시간표를 해석한다. 치환한 참조는 resolve가 확인하고 선택된 Playback.segment에 인덱스만 넘긴다. 0은 초기화, 1부터는 미디어다. 외부 MPD 입력과 공개 경로는 없다.

## 플레이어 선택과 비용

[유형 지원 확인과 SourceBuffer](https://www.w3.org/TR/media-source-2/)를 이용하는 제한된 VOD 어댑터를 사용한다. 기존 패키저는 한 조각에 비디오와 선택적 오디오의 [fMP4 조각](https://www.w3.org/TR/mse-byte-stream-format-isobmff/)을 순서대로 담는다. 내부 MPD의 시간표와 참조만 읽고 선택한 화질의 초기화 및 미디어를 한 버퍼에 순차 추가한다. 새 패키지와 추가 저장 사본은 0개다. XML 크기는 구간 수와 화질 수의 합에 비례한다. MSE에는 직전, 현재, 다음 구간까지 추가한다. 구간당 최대 32 MiB이고 다음 구간은 시작까지 20초 이내일 때만 읽는다. 이 한도는 입력 데이터 기준이며 브라우저 디코더 메모리와 Playback별 캐시(최대 32 MiB)는 별도다. 탐색 시 이전 읽기를 취소하고 updateend 뒤 버퍼를 정리한다.

[dash.js 인터셉터](https://dashif.org/dash.js/pages/usage/network-interceptor.html)는 HTTP 요청·응답 수정을 제공한다. 로컬 참조를 네트워크 없이 처리하려면 별도 연결이 필요하다. [Shaka NetworkingEngine](https://shaka-project.github.io/shaka-player/docs/api/shaka.net.NetworkingEngine.html)의 registerScheme은 전용 스킴을 등록할 수 있지만 추가 플레이어 번들과 전역 등록의 세션 분리, 다중화된 트랙 호환성 검증이 필요하다. 현재 범위에서는 둘 다 추가하지 않는다.

## 실패 처리와 시험

MSE나 MIME 조합이 지원되지 않을 때만 dashStream이 undefined를 반환하고 withDash가 기존 HLS로 연결한다. HLS도 불가능하면 원본 다운로드를 안내한다. 준비 실패는 예외로, 재생 실패는 onFailure(error)로 전달한다. #27 PlaybackError를 그대로 전달하고 visible이 false면 stale, 시간표나 초기화 정보가 잘못되면 integrity로 처리한다. 4초마다 가시성을 재확인한다. 실패하면 요청과 재생을 중단하고 해당 캐시를 비운다. 기존 Video의 인자 없는 오류 콜백에서 오류 종류별로 안내하려면 통합 시 콜백 타입도 확장해야 한다.

web에서 `npm run check`로 단위 테스트를 실행한다. ffmpeg(libx264, AAC)와 Playwright Chromium이 있으면 `node scripts/check-dash.mjs`로 임시 합성 영상을 실제 패키저에 통과시켜 시작, 구간 제거, 탐색, 끝까지 재생, 미리보기와 단일 사본 재개를 확인한다. 인터리브 영상은 #26의 샘플별 버퍼 수정이 필요하다. 실제 계정 세션, 원본 교체 및 손상 검증은 앱 연결 후 별도로 시험한다.
