# 업로드와 영상 재생 검증

[개발과 검증](../README.md#개발과-검증)에 따라 웹을 빌드하고 백엔드 테스트와 `bootJar`를 실행해 H2와 JAR을 준비한다. FFmpeg(libx264, AAC)와 검사할 브라우저(Chrome, Playwright Firefox·WebKit)가 필요하다. 저장소 루트에서 실행한다.

[media-check.sh](../scripts/media-check.sh)는 합성 영상과 임시 H2 서버를 만들고 종료 시 임시 디렉터리를 지운다. 결과를 보관하려면 표준 출력을 파일로 저장한다.

## 업로드 성능

```sh
scripts/media-check.sh upload > /tmp/crypcloud-upload.jsonl
```

측정 목적에 따라 `upload` 자리에 다음 인수를 넣는다.

| 인수 | 비교할 항목 | 영상 |
|---|---|---|
| `upload` | 일반·암호화 파일 전송, 영상 사본 수에 따른 게시 시간 | 720p 18초 |
| `encode`, `encode-firefox` | 암호화 원본과 360p·720p 사본 게시 시간 | 1080p 24초 |
| `encode-long` | 긴 영상의 변환 시간과 메모리 사용량 | 1080p 120초 |
| `fallback`, `fallback-firefox` | FFmpeg.wasm으로 강제 변환할 때의 게시 시간 | 720p 18초 |

기본 브라우저는 Chrome이다. [측정 코드](../web/scripts/upload-bench.mjs)에서 브라우저와 모드에 따라 반복 횟수와 지연 조건이 달라지므로 같은 조건끼리 비교한다.

- `original`과 `total`은 업로드 시작부터 각각 원본 게시와 모든 사본 게시까지 걸린 시간(ms)이다. 사전 분석과 게시 후 검증은 제외한다.
- `engines`에서 실제 변환 경로를 확인한다. 마지막 다중 화질 실행에서 원본 해시 대조와 사본 재생·탐색을 마치면 `verify` 행이 출력된다.
- `delay`는 PUT 응답 뒤에 추가로 기다리는 시간(ms)이다. `memory`는 250ms마다 합산한 브라우저 프로세스의 최대 RSS(KiB)로, 공유 메모리가 중복될 수 있다.

1시간 영상으로 Chrome에서 업로드 대역폭 100Mbps와 지연 20ms를 모의하려면 다음과 같이 실행한다. 게시 후 검증 단계에서는 제한을 해제한다.

```sh
BENCH_HOUR=1 BENCH_MBPS=100 scripts/media-check.sh encode-long
```

## 재생 자동 검사

```sh
MEDIA_PROFILES=chrome,webkit scripts/media-check.sh > /tmp/crypcloud-media.jsonl
(cd web && node scripts/check-fallback.mjs)
(cd web && node scripts/check-adaptive.mjs)
(cd web && node scripts/check-dash.mjs)
```

- 인수 없이 실행하면 원본과 사본의 재생·탐색, 다운로드와 오류 복구를 검사한다. `MEDIA_PROFILES`를 생략하면 `chrome`, `firefox`, `webkit`, `pixel`, `iphone`을 모두 실행한다.
- [FFmpeg 동기화 검사](../web/scripts/check-fallback.mjs)는 15분짜리 저해상도 영상에서 점멸과 신호음의 차이가 한 프레임 미만인지 확인한다. 고해상도 메모리 부하는 별도로 측정한다.
- [원본 회귀 테스트](../web/e2e/original.spec.ts)는 [통합 테스트](../README.md#ci-통합-테스트-재실행)에서 128 MiB를 넘는 영상의 탐색과 사본 전환을 확인한다.

## 실기기 검증

모바일 프로필만으로는 OS 저장 권한과 화면 잠금 후 동작을 확인할 수 없다. iPhone Safari와 Android Chrome에서 테스트 계정과 같은 합성 파일을 사용한다. 기기·OS·브라우저 버전과 네트워크, 남은 공간을 함께 기록한다.

1. 일반·암호화 방식으로 128 MiB와 그보다 1바이트 작거나 큰 파일을 올린다. 공간이 충분하면 10 GiB도 확인한다. 저장 선택기 제공 여부를 기록하고 다운로드한 파일의 크기와 SHA-256을 원본과 대조한다.
2. 선택기 취소, 권한 거부, 네트워크 단절 이후 오류 안내와 임시 파일을 확인한다. 복구 후 다시 내려받아 해시를 비교한다.
3. 점멸·신호음 영상과 무음 영상으로 원본과 HLS·DASH 사본을 재생한다. 첫 프레임과 앞뒤 탐색(76% → 23%) 지연, 미리보기, 음성 동기를 확인한다.
4. 앱 전환과 화면 잠금 후 재생 위치와 소리를 확인한다. 30분 이상 입력 없이 둔 뒤 세션 만료와 재인증을 확인한다.
