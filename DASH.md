# 기기 내 DASH 재생 설계 (#29)

영상 파일 정보에서 **MPEG-DASH**를 누르면 재생 사본으로 시작한다. 기존 **재생**은 그대로 HLS를 사용하며 사본이 없는 영상은 기존 원본 열기 경로를 따른다. DASH를 선택했는데 사본이 없으면 원본 다운로드를 안내한다. 여러 화질이 있으면 같은 화질 목록에서 자동과 수동을 선택한다. 재생 중 DASH를 지원하지 않는 브라우저에서는 ‘DASH 미지원 · HLS 재생’으로 전송 방식을 표시한다.

## 입력과 신뢰 경계

- #27의 loadRendition이 로그인 세션으로 사본을 열고 암호화된 메타데이터의 인증, 원본 버전과 사본 ID, 높이, 검증 목록을 확인한다. DASH는 이렇게 열린 같은 원본의 Playback만 받는다. 원본과 사본의 연결을 확인할 수 있는 곳은 loadRendition이며, DASH에 키, salt, 원격 URL이나 별도 시간표를 전달하지 않는다.
- [Player](web/src/media/Player.tsx)는 [withDash](web/src/media/dashStream.ts)로 만든 StreamFactory를 유지하고 원본 버전과 전송 방식을 React key에 포함한다. #28은 필요한 사본만 여는 방식이므로 UI에서는 선택한 화질의 단일 MPD를 생성한다. 화질을 바꿀 때 이전 요청을 취소하고 재생 위치와 일시 정지 여부를 이어받는다. 여러 사본을 이미 연 호출자는 `await dashStream(playbacks, selectedId, lifetimeSignal, events?)`로 정렬된 다중 화질 MPD에서 원하는 사본을 선택할 수 있다.
- 어댑터는 segment(0)으로 확인한 초기화 조각을 mp4box로 읽어 AVC와 선택적 AAC 코덱을 얻는다. 사본 용량과 재생 시간으로 평균 비트율(bps)을 추정한다. 이 값은 자동 화질 선택에 쓰지 않는다. #28의 정책은 onSeek와 현재 세대에서 검증 후 추가 완료한 네트워크 전송의 onBuffered만 받는다. 캐시 적중과 미리보기는 제외한다.
- [생성기](web/src/media/dash.ts)는 오디오 코덱 일치와 모든 구간 경계를 검사한다. 키프레임 정렬은 #27 패키저의 책임이다. [DASH-IF 시간 모델](https://dashif.org/Guidelines-TimingModel/)에 따라 정적 단일 Period에 SegmentTemplate과 명시적 SegmentTimeline을 공유한다. 패키저가 기록한 소수점 여섯 자리 초를 정수 마이크로초로 변환한다. 반올림이 필요하거나 누적 정밀도가 손실되면 거부한다.
- 내부에서 생성한 MPD만 DOMParser로 읽어 템플릿과 시간표를 해석한다. 치환한 참조는 resolve가 확인하고 선택된 Playback.segment에 인덱스만 넘긴다. 0은 초기화, 1부터는 미디어다. 외부 MPD 입력과 공개 경로는 없다.

## 플레이어 선택과 비용

[유형 지원 확인과 SourceBuffer](https://www.w3.org/TR/media-source-2/)를 이용하는 제한된 VOD 어댑터를 사용한다. 기존 패키저는 한 조각에 비디오와 선택적 오디오의 [fMP4 조각](https://www.w3.org/TR/mse-byte-stream-format-isobmff/)을 순서대로 담는다. 내부 MPD의 시간표와 참조만 읽고 선택한 화질의 초기화 및 미디어를 한 버퍼에 순차 추가한다. 새 패키지와 추가 저장 사본은 0개다. XML 크기는 구간 수와 화질 수의 합에 비례한다. [MSE 버퍼](web/src/media/dashBuffer.ts)는 현재부터 20초 안에 시작하는 최대 20개 구간을 대상으로 하며, 구간을 읽기 전에 최대 32 MiB를 예약해 앞으로 재생할 입력 데이터 합을 64 MiB로 제한한다. 직전 키프레임 구간 하나를 별도로 남긴다. 이 한도는 입력 데이터 기준이며 브라우저 디코더 메모리와 Playback별 캐시(최대 32 MiB)는 별도다. 탐색 시 이전 읽기를 취소하고 updateend 뒤 버퍼를 정리한다.

[dash.js 인터셉터](https://dashif.org/dash.js/pages/usage/network-interceptor.html)는 HTTP 요청·응답 수정을 제공한다. 로컬 참조를 네트워크 없이 처리하려면 별도 연결이 필요하다. [Shaka NetworkingEngine](https://shaka-project.github.io/shaka-player/docs/api/shaka.net.NetworkingEngine.html)의 registerScheme은 전용 스킴을 등록할 수 있지만 추가 플레이어 번들과 전역 등록의 세션 분리, 다중화된 트랙 호환성 검증이 필요하다. 현재 범위에서는 둘 다 추가하지 않는다.

## 실패 처리와 시험

MSE나 MIME 조합이 지원되지 않을 때만 dashStream이 undefined를 반환하고 withDash가 기존 HLS로 연결한다. HLS도 불가능하면 원본 다운로드를 안내한다. 준비 실패는 예외로, 재생 실패는 onFailure(error)로 전달한다. #27 PlaybackError를 그대로 전달하고 visible이 false면 stale, 시간표나 초기화 정보가 잘못되면 integrity로 처리한다. 4초마다 가시성을 재확인한다. 실패하면 요청과 재생을 중단하고 해당 캐시를 비운다. 검증이나 권한 확인에 실패하면 HLS 또는 다른 화질로 재시도하지 않는다.

web에서 `npm run check`로 단위 테스트를 실행한다. ffmpeg(libx264, AAC)와 Playwright Chromium이 있으면 `node scripts/check-dash.mjs`로 임시 합성 영상을 실제 패키저에 통과시켜 시작, 구간 제거, 탐색, 끝까지 재생, 미리보기와 단일 사본 재개를 확인한다. 인터리브 영상은 #26의 샘플별 버퍼 수정을 사용한다.

- `DASH=1 node scripts/check-adaptive.mjs`는 로컬 Chrome에서 합성한 64초 AVC/AAC 영상으로 고정 화질과 자동 화질을 비교한다. 5 Mbps → 420 kbps → 5 Mbps 전송 지연, 수동 전환과 일시 정지, 소리·화면 마커, 초기 시간, 버퍼 고갈 및 전환을 포함한 정지 시간, JS 힙과 외부 버퍼의 표본 최댓값을 기록한다. 기기 전체 메모리와 디코더 메모리는 측정하지 않는다.
- [단일](web/scripts/fixtures/single.mpd)·[다중](web/scripts/fixtures/aligned.mpd) 합성 XML은 단위 테스트에서 생성 결과와 일치해야 한다. [MPEGGroup의 DASH-MPD.xsd](https://github.com/MPEGGroup/DASHSchema/blob/1b2ebdb327735f08d674ee522399d30aff2f16d8/DASH-MPD.xsd)와 W3C의 xlink.xsd, xml.xsd를 로컬로 받아 schemaLocation이 로컬 사본을 가리키게 한 뒤 `xmllint --nonet --noout --schema /path/to/DASH-MPD.xsd scripts/fixtures/*.mpd`로 확인한다.
- 격리한 로컬 PostgreSQL과 앱에서 `E2E_ORIGIN`과 12초 MP4 경로 `E2E_VIDEO`를 지정하고 `npx playwright test e2e/dash.spec.ts e2e/renditions.spec.ts`를 실행한다. 로그인 세션 종료, 원본 교체, 변조 응답, 전환 중 요청 취소, 탐색, 지원 불가 안내를 검증한다. 다중 화질 시험은 합성 AVC/AAC 두 사본을 암호화해 테스트 API로 게시한다.
