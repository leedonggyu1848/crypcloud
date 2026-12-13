# 기기 내 DASH 재생 설계 (#29)

영상 파일 정보에서 **MPEG-DASH**를 누르면 재생 사본으로 시작한다. 기존 **재생**은 그대로 HLS를 사용하며 사본이 없는 영상은 기존 원본 열기 경로를 따른다. DASH를 선택했는데 사본이 없으면 원본 다운로드를 안내한다. 여러 화질이 있으면 같은 화질 목록에서 자동과 수동을 선택한다. 재생 중 DASH를 지원하지 않는 브라우저에서는 ‘DASH 미지원 · HLS 재생’으로 전송 방식을 표시한다.

## 입력과 신뢰 경계

- #27의 loadRendition이 로그인 세션으로 사본을 열고 암호화된 메타데이터의 인증, 원본 버전과 사본 ID, 높이, 검증 목록을 확인한다. DASH는 이렇게 열린 같은 원본의 Playback만 받는다. 원본과 사본의 연결을 확인할 수 있는 곳은 loadRendition이며, DASH에 키, salt, 원격 URL이나 별도 시간표를 전달하지 않는다.
- [Player](web/src/media/Player.tsx)는 [withDash](web/src/media/dashStream.ts)로 만든 StreamFactory를 유지하고 원본 버전과 전송 방식을 React key에 포함한다. #28은 필요한 사본만 여는 방식이므로 UI에서는 선택한 화질의 단일 MPD를 생성한다. 화질을 바꿀 때 이전 요청을 취소하고 재생 위치와 일시 정지 여부를 이어받는다. 선택하지 않은 사본은 초기화 조각이나 복호화 캐시를 미리 열지 않는다. 따라서 일부 화질을 준비하지 못해도 이용 가능한 사본으로 시작할 수 있다.
- 같은 원본의 검증된 사본 여러 개를 이미 가진 호출자는 `const choose = await openDashPresentation(playbacks, lifetimeSignal)`로 비공개 MPD 하나를 만들 수 있다. 사본별로 검증된 초기화 조각과 시간표를 확인한 다음 이 MPD의 Representation을 `choose?.(copy.id, events)`로 선택한다. 선택을 바꿀 때 이전 스트림의 정리 함수를 호출한다. 각 스트림은 자기 사본의 조각만 읽으며 공통 lifetimeSignal로 준비와 재생을 종료할 수 있다. 목록에 넣은 사본 중 하나라도 시간표나 검증에 실패하면 MPD 생성을 중단한다.
- 어댑터는 segment(0)으로 확인한 초기화 조각을 mp4box로 읽어 AVC와 선택적 AAC 코덱을 얻는다. 사본 용량과 재생 시간으로 평균 비트율(bps)을 추정한다. 이 값은 자동 화질 선택에 쓰지 않는다. #28의 정책은 onSeek와 현재 세대에서 검증 후 추가 완료한 네트워크 전송의 onBuffered만 받는다. 캐시 적중과 미리보기는 제외한다.
- [생성기](web/src/media/dash.ts)는 오디오 코덱 일치와 모든 구간 경계를 검사한다. 키프레임 정렬은 #27 패키저의 책임이다. [DASH-IF 시간 모델](https://dashif.org/Guidelines-TimingModel/)에 따라 정적 단일 Period에 SegmentTemplate과 명시적 SegmentTimeline을 공유한다. 패키저가 기록한 소수점 여섯 자리 초를 정수 마이크로초로 변환한다. 반올림이 필요하거나 누적 정밀도가 손실되면 거부한다.
- 내부에서 생성한 MPD만 DOMParser로 읽어 템플릿과 시간표를 해석한다. 치환한 참조는 resolve가 확인하고 선택된 Playback.segment에 인덱스만 넘긴다. 0은 초기화, 1부터는 미디어다. 외부 MPD 입력과 공개 경로는 없다.

## 플레이어 선택과 비용

[유형 지원 확인과 SourceBuffer](https://www.w3.org/TR/media-source-2/)를 이용하는 제한된 VOD 어댑터를 사용한다. 기존 패키저는 한 조각에 비디오와 선택적 오디오의 [fMP4 조각](https://www.w3.org/TR/mse-byte-stream-format-isobmff/)을 순서대로 담는다. 내부 MPD의 시간표와 참조만 읽고 선택한 화질의 초기화 및 미디어를 한 버퍼에 순차 추가한다. 새 패키지와 추가 저장 사본은 0개다. XML 크기는 구간 수와 화질 수의 합에 비례한다. [MSE 버퍼](web/src/media/dashBuffer.ts)는 현재부터 20초 안에 시작하는 최대 20개 구간을 대상으로 하며, 구간을 읽기 전에 최대 32 MiB를 예약해 앞으로 재생할 입력 데이터 합을 64 MiB로 제한한다. 직전 키프레임 구간 하나를 별도로 남긴다. 이 한도는 입력 데이터 기준이며 브라우저 디코더 메모리와 Playback별 캐시(최대 32 MiB)는 별도다. 탐색 시 이전 읽기를 취소하고 updateend 뒤 버퍼를 정리한다.

[dash.js 인터셉터](https://dashif.org/dash.js/pages/usage/network-interceptor.html)는 HTTP 요청·응답 수정을 제공한다. 로컬 참조를 네트워크 없이 처리하려면 별도 연결이 필요하다. [Shaka NetworkingEngine](https://shaka-project.github.io/shaka-player/docs/api/shaka.net.NetworkingEngine.html)의 registerScheme은 전용 스킴을 등록할 수 있지만 추가 플레이어 번들과 전역 등록의 세션 분리, 다중화된 트랙 호환성 검증이 필요하다. 현재 범위에서는 둘 다 추가하지 않는다.

## 실패 처리와 시험

MSE나 MIME 조합이 지원되지 않을 때만 dashStream이 undefined를 반환하고 withDash가 기존 HLS로 연결한다. HLS도 불가능하면 원본 다운로드를 안내한다. 준비 실패는 예외로, 재생 실패는 onFailure(error)로 전달한다. DASH와 대체 HLS 모두 #27의 PlaybackError를 전달한다. 원본의 사본 목록 요청이 404이면 `stale`, 인증된 목록에 남은 사본의 조각이 404이거나 시간표·초기화 정보가 잘못되면 `integrity`로 처리한다. 목록 조회에 성공하고 사본이 사라진 경우에만 `missing-copy`로 해당 화질을 제외한다. 이때 네트워크 재시도 없이 #28이 남은 화질로 재생 위치와 일시 정지 여부를 이어받는다.

DASH 디코더 오류와 대체 HLS에서 분류하지 못한 재생 오류는 `media`로 전달한다. #28은 해당 사본만 현재 세션에서 제외하고 다른 검증된 화질로 재생 위치와 일시 정지 여부를 이어받는다. 네트워크 재시도는 하지 않으며 남은 사본이 없으면 재생 중지를 알린다.

DASH 어댑터는 4초마다 사본의 가시성을 확인한다. 가시성 확인과 초기화·미디어 조각 읽기에서 `PlaybackError("network")`가 발생하면 250 ms, 750 ms를 기다려 최대 두 번 더 시도한다. 탐색은 이전 미디어 읽기와 대기를 취소하고 스트림 종료는 가시성 확인까지 취소한다. 네트워크 재시도를 소진하면 #28에 복구를 맡긴다. 권한·무결성·원본 검증에 실패하면 요청과 재생을 중단하고 해당 캐시를 비운다. 이 경우 HLS 또는 다른 화질로 재시도하지 않는다. 이미 추가한 MSE 데이터는 네트워크 재시도 대상에서 제외한다.

web에서 `npm run check`로 단위 테스트를 실행한다. ffmpeg(libx264, AAC)와 Playwright Chromium이 있으면 `node scripts/check-dash.mjs`로 360p와 720p AVC/AAC 영상을 별도로 인코딩해 실제 패키저에 통과시킨다. 마지막 구간이 더 짧은 두 시간표가 정확히 일치하는지 확인하고, 같은 MPD에서 두 화질을 차례로 선택해 디코딩된 높이와 앞뒤 탐색, 선택하지 않은 화질로의 미디어 요청 부재를 검증한다. 구간 제거, 끝까지 재생, 미리보기, 단일 사본 재개와 이전 정리 함수의 중복 호출도 확인한다. 인터리브 영상은 #26의 샘플별 버퍼 수정을 사용한다.

- `DASH=1 node scripts/check-adaptive.mjs`는 로컬 Chrome에서 합성한 64초 AVC/AAC 영상으로 고정 화질과 자동 화질을 비교한다. 5 Mbps → 420 kbps → 5 Mbps 전송 지연, 수동 전환과 일시 정지, 소리·화면 마커, 초기 시간, 버퍼 고갈 및 전환을 포함한 정지 시간, JS 힙과 외부 버퍼의 표본 최댓값을 기록한다. 기기 전체 메모리와 디코더 메모리는 측정하지 않는다.
- [단일](web/scripts/fixtures/single.mpd)·[다중](web/scripts/fixtures/aligned.mpd) 합성 XML은 단위 테스트에서 생성 결과와 일치해야 한다. [MPEGGroup의 DASH-MPD.xsd](https://github.com/MPEGGroup/DASHSchema/blob/1b2ebdb327735f08d674ee522399d30aff2f16d8/DASH-MPD.xsd)와 W3C의 xlink.xsd, xml.xsd를 로컬로 받아 schemaLocation이 로컬 사본을 가리키게 한 뒤 `xmllint --nonet --noout --schema /path/to/DASH-MPD.xsd scripts/fixtures/*.mpd`로 확인한다.
- 격리한 로컬 PostgreSQL과 앱에서 `E2E_ORIGIN`과 12초 MP4 경로 `E2E_VIDEO`를 지정하고 `npx playwright test e2e/dash.spec.ts e2e/adaptive.spec.ts e2e/renditions.spec.ts`를 실행한다. 목록 조회 실패 시 원본 요청이 없는지 확인한다. 로그인 세션 종료, 원본 교체, 변조 응답, 503 이후 복구, HLS에서 403과 404 구분, 전환 중 요청 취소, 탐색, 지원 불가 안내를 검증한다. 자동 화질 시험은 HLS와 DASH에서 실제 암호화 조각 읽기를 지연시켜 360p에서 720p로 올라가는지, 수동 전환을 취소하는지 확인한다. 필수 DASH 시험은 AAC 인코더가 없는 환경에서도 실행하도록 무음 AVC 원본을 앱에서 업로드하고 360p와 720p 암호화 사본을 생성한다. 일시 정지 중 화질을 바꾸고 선택한 사본을 삭제한 뒤 남은 화질의 위치와 정지 상태를 확인한다.
