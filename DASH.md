# 기기 내 DASH 재생 설계 (#29)

현재 범위는 [MPD 생성과 참조 해석](web/src/media/dash.ts)까지다. Player와 Video 연결은 #27의 화질 전환 인터페이스 확정 후 진행한다.

## 입력과 신뢰 경계

`await buildDash(item.version, playbackIds, open)`은 `{ mpd, resolve }`를 반환한다. 기존 파일은 `[item.playback]`을 넘긴다. 여러 화질은 같은 원본에서 준비가 끝난 사본만 넘긴다.

- `open(id)`는 현재 세션에서 해당 사본의 describe 결과를 받아 암호화 모드라면 `keys().open("playback/" + id, manifest)`로 인증한 뒤 파싱한다. 일반 모드는 기존 로그인 세션과 서버가 신뢰 경계다. 생성기 자체는 인증을 수행하지 않는다.
- 반환값은 `{ manifest, digests, codecs, bandwidth }`다. manifest는 playbackSchema 객체다. 기존 사본에는 코덱과 대역폭이 없다. 검증된 초기화 조각에서 기존 mp4box로 AVC와 선택적 AAC 코덱을 읽고, 인증된 사본 크기와 재생 시간으로 평균 비트율(bps)을 추정한다. 크기가 없으면 검증한 첫 미디어 조각 크기와 해당 길이로 추정한다. 이 값은 자동 화질 전환의 근거로 쓰지 않는다.
- 생성기는 원본과 사본 ID, 초기화를 포함한 SHA-256 목록 형식과 개수, 오디오 코덱 일치, 모든 구간 경계를 검사한다. 키프레임 정렬은 #27 패키저의 책임이다. [DASH-IF 시간 모델](https://dashif.org/Guidelines-TimingModel/)에 따라 정적 단일 Period에 SegmentTemplate과 명시적 SegmentTimeline을 공유한다. 패키저의 소수점 여섯 자리 초를 정수 마이크로초로 변환한다. 반올림이 필요하거나 누적 정밀도가 손실되면 거부한다.
- MPD와 해석기는 재생 인스턴스 안에만 둔다. 템플릿을 치환한 문자열을 그대로 `resolve(reference)`에 넘겨 얻은 `{ id, index }`로 같은 사본의 기존 segment/readPart를 호출한다. 0은 초기화, 1부터는 미디어다. 브라우저 탐색, fetch, 외부 MPD 입력, 서버 공개 경로는 두지 않는다.

## 플레이어 선택과 비용

[유형 지원 확인과 SourceBuffer](https://www.w3.org/TR/media-source-2/)를 이용하는 제한된 VOD 어댑터를 권장한다. 기존 패키저는 한 조각에 비디오와 선택적 오디오의 [fMP4 조각](https://www.w3.org/TR/mse-byte-stream-format-isobmff/)을 순서대로 담는다. 내부 MPD의 시간표와 참조만 읽고 선택한 화질의 초기화 및 미디어를 한 버퍼에 순차 추가한다. 새 패키지와 추가 저장 사본은 0개다. XML 크기는 구간 수와 화질 수의 합에 비례한다. 직접 관리할 비용은 탐색 시 이전 요청 취소, updateend 직렬화, 버퍼 상한과 제거, 화질 전환 시 재초기화 및 재생 위치 복구다.

[dash.js 인터셉터](https://dashif.org/dash.js/pages/usage/network-interceptor.html)는 HTTP 요청·응답 수정을 제공한다. 로컬 참조를 네트워크 없이 처리하려면 별도 연결이 필요하다. [Shaka NetworkingEngine](https://shaka-project.github.io/shaka-player/docs/api/shaka.net.NetworkingEngine.html)의 registerScheme은 전용 스킴을 등록할 수 있지만 추가 플레이어 번들과 전역 등록의 세션 분리, 다중화된 트랙 호환성 검증이 필요하다. 현재 범위에서는 둘 다 추가하지 않는다.

## 연결 시 확인할 동작

정확한 MIME과 코덱 조합을 지원하지 않으면 기존 HLS 로더를 사용하고 HLS도 불가능하면 원본 다운로드를 안내한다. 세션 만료, 원본 교체, 인증·검증 실패 시에는 요청을 중단하고 버퍼와 캐시를 폐기한다. 다른 경로로 재시도하지 않는다. 합성 영상으로 단일 화질 시작, 경계 앞뒤 및 마지막 구간 탐색, 수동 전환과 음성 동기화, 지원 불가 기기, 만료·교체·손상 시 중단까지 브라우저에서 검증한다.
