# 로깅과 오류 추적 설계

[서버 관측 모듈](../backend/src/main/java/io/crypcloud/observability)은 API 요청, 파일 처리 결과와 백그라운드 작업을 기록한다. [기본 배포](architecture.md)는 별도 수집기 없이 동작한다.

## 시작하기

- 기본 설정에서 `docker compose logs --no-log-prefix app`으로 한 줄 JSON을 읽는다. 5xx 응답의 `X-Request-Id`를 복사한 뒤 `docker compose logs --no-log-prefix app | grep -F '요청번호'`로 찾는다. 응답 자체를 받지 못한 경우에는 사용자가 요청 번호를 알 수 없다.
- `.env`의 `LOG_ENV`와 `RELEASE`로 환경과 배포 버전을 구분한다. 기본값은 `local`, `dev`다. 영문, 숫자, 마침표, 밑줄, 하이픈만 허용하며 최대 64자다.
- JAR 단독 실행 시 `METRICS_ENABLED=true`로 켜면 `http://127.0.0.1:9091/metrics`에서 Prometheus 형식으로 조회한다. 인증이 없는 별도 포트이므로 `METRICS_BIND`와 `METRICS_PORT`를 바꿀 때 접근 범위를 확인한다.
- [V17 마이그레이션](../backend/src/main/resources/db/migration/V17__upload_operation.sql)은 original에 nullable UUID 열을 추가한다. 기존 원본에 대한 소급 생성은 없다. 전환 전부터 열린 업로드는 작업 번호나 만료 통계가 누락될 수 있다.

### 대시보드와 중앙 검색 켜기

`.env`에 기존 DB 설정과 별도의 `GRAFANA_PASSWORD`를 설정한다. [모니터링 구성](../compose.monitoring.yaml)을 함께 사용한다.

```sh
docker compose -f compose.yaml -f compose.monitoring.yaml up -d --build
```

[Grafana](http://127.0.0.1:3000/d/crypcloud)에서 최초 사용자 `admin`으로 로그인한다. 포트는 `GRAFANA_PORT`로 변경한다. 비밀번호는 Grafana 볼륨 초기화 시 적용된다. 대시보드 검색란에 요청 번호나 작업 번호를 넣고 오류 이벤트에서 지문을 확인한다. Grafana Explore에서도 다음과 같이 찾을 수 있다.

```logql
{service_name="crypcloud"} | json | request_id="ab00112233445566778899aabbccddee"
{service_name="crypcloud"} | json | error_fingerprint="996091032cfa87fc96959403d09f2eaa"
```

Prometheus는 15초마다 내부 포트를 수집한다. Alloy는 앱의 이벤트 전용 볼륨을 읽어 Loki로 전달한다. Docker 소켓이나 원본 볼륨을 공유하지 않는다. Grafana만 호스트의 루프백에 게시한다. 운영자는 서비스 계정 관리자와 별도로 Grafana 접근을 관리한다. 중단은 같은 파일 조합으로 `down`을 실행한다. DB와 파일 볼륨이 포함되므로 `-v`를 붙이지 않는다.

## 질문에 따라 기록을 선택한다

| 질문 | 기준 데이터 | 보장 범위 |
|---|---|---|
| 어제 몇 명이 활동했고 원본을 몇 건 올렸나? | 기존 [Usage](../backend/src/main/java/io/crypcloud/account/query/Usage.java), `usage_day`, `usage_start` | UTC 기준 계정별 집계. 원본 게시와 업로드 건수는 함께 커밋한다. |
| 누가 계정을 정지했나? | 기존 `account_audit`와 관리자 조회 API | 행위자와 대상 식별자는 감사 저장소에 둔다. 새 관리 명령도 변경과 감사 행을 한 트랜잭션으로 기록한다. |
| 어느 API가 느리고 저장소가 얼마나 자주 실패하나? | Micrometer 카운터·히스토그램·게이지 | 프로세스에서 표본 추출 전에 전수 측정한다. 재시작과 수집 공백에 따라 관측값이 달라질 수 있다. |
| 특정 요청이 어디서 실패했고 같은 오류가 다시 생겼나? | 구조화 이벤트와 오류 그룹 | 요청별 상세 진단용이다. 전송 실패나 표본 추출로 누락될 수 있다. |
| 브라우저에서 복호화나 재생이 끝났나? | 선택적으로 수집한 웹 이벤트 | 수신한 클라이언트 보고에 한정한다. 계정 상태나 과금 판단에 쓰지 않는다. |

```mermaid
flowchart LR
    UI[브라우저와 워커] -->|기존 API| API[Spring 요청 처리]
    UI -. 선택한 진단 보고 .-> Gate[같은 출처의 수집 API]
    API --> Cmd[명령과 백그라운드 작업]
    Cmd --> DB[(사용량과 감사 이력)]
    DB --> Admin[관리자 화면]
    Gate --> Safe[타입 검사와 필드 제한]
    API --> Safe
    Cmd --> Safe
    Safe --> Queue[크기가 제한된 비동기 큐]
    Queue --> Stdout[한 줄 JSON]
    Queue -. 선택형 회전 파일 .-> Alloy --> Logs[로그 검색과 오류 그룹]
    Safe --> Meter[Micrometer]
    Meter -. 내부망 수집 .-> Prom[Prometheus와 알림]
```

수집기와 앱 사이에는 동기 네트워크 호출이 없다. 앱 내부 큐가 가득 차거나 수집기가 파일 회전을 따라가지 못하면 일부 진단 기록이 유실될 수 있다.

## 한 작업을 따라가는 방법

1. **요청** — Spring Security 앞의 서블릿 필터가 API 요청마다 무작위 128비트 `request_id`를 발급하고 응답 시작 전에 `X-Request-Id`를 설정한다. 외부에서 받은 동명 헤더는 무시한다. 로그인 거절, CSRF 실패, 429와 5xx에도 적용한다. [웹 전송 코드](../web/src/api/http.ts)의 `ApiError`에 번호를 보관하고 5xx 메시지에 덧붙인다.
2. **여러 요청** — 최초 업로드 예약이나 인코딩 접수 시 서버가 별도의 무작위 `operation_id`를 만든다. 업로드는 준비 중인 버전에, 인코딩은 작업 상태에 연결한다. 재개·조각·확정 요청은 권한 확인 후 기존 상태에서 번호를 읽는다. 진단만을 위해 조각마다 DB를 추가 조회하지 않는다. 연결할 상태가 없으면 요청 번호만 남긴다. 원본은 게시·취소·만료 처리 시 번호를 지운다. 인코딩은 작업 상태와 함께 보관한다.
3. **실행 경계** — 동기 서블릿 요청은 필터에서 MDC에 요청 번호와 작업 번호를 두고 종료 시 원래 상태로 복원한다. 인코딩 작업은 제출 시 별도 작업 번호를 전달한다. 예약 작업은 실행마다 새 번호를 사용한다. 비동기 서블릿 응답을 추가할 경우 완료 콜백까지 계측을 연장해야 한다.
4. **최종 판정** — [FailureAdvice](../backend/src/main/java/io/crypcloud/security/FailureAdvice.java)와 보안 핸들러는 HTTP 상태를 설정한다. 요청 종료 지점이 최종 상태와 단조 시계로 잰 시간을 한 번 기록한다. 미처리 예외는 전파 전에 안전한 분류를 보존하고 응답이 이미 시작됐다면 실제 상태와 별개로 전송 실패를 표시한다. 같은 예외를 서비스·컨트롤러·필터마다 보고하지 않는다.

예를 들어 조각 PUT이 저장소 시간 초과로 실패하고 재시도 후 확정되면 요청 번호는 세 개, 작업 번호는 하나다. 첫 요청 번호로 오류를 찾고 작업 번호로 게시 성공을 확인한다. HTTP 실패는 1회, 조각 요청은 2회, 게시된 원본은 1건이다. 성공한 조각 로그가 생략돼도 지표에는 두 시도가 남는다.

## 이벤트 계약 v1

UTF-8 JSON 객체 하나를 한 줄에 쓴다. 최대 4 KiB다. 공통 필드와 이벤트별로 정의한 `attrs`만 직렬화한다. 선택 필드는 값이 없으면 생략한다.

| 필드 | 형식과 의미 |
|---|---|
| `v`, `event`, `event_id` | 정수 1, 아래 고정 이벤트명, 발생 시 만든 소문자 32자리 16진수 난수. 수집기 재전송 시 유지한다. |
| `ts`, `env`, `release`, `source` | 서버 UTC 시각(RFC 3339 밀리초), 배포 환경, 빌드 식별자, `api/worker/web`. 웹은 서버 수신 시각과 서버 배포 버전을 쓴다. |
| `level`, `outcome` | `INFO/WARN/ERROR`, `success/rejected/failed/cancelled/partial/deferred`. 예상된 거절과 사용자 취소는 INFO, 복구 가능한 지연과 일부 성공은 WARN, 처리되지 않은 실패는 ERROR다. |
| `request_id`, `operation_id` | 각각 요청과 작업에 해당할 때만 넣는 32자리 소문자 16진수. 접근 권한을 부여하지 않는다. |
| `duration_ms` | 시작과 끝을 잰 경우에만 넣는 0 이상의 정수. 대기 시간은 별도 지표로 잰다. |
| `code`, `error` | 성공 외에는 고정 사유 코드가 필수다. 오류 그룹 대상에만 `error`를 붙인다. |
| `attrs` | 이벤트별 허용 필드 객체. 배열·임의 맵·자유 입력 문자열을 받지 않는다. |

```json
{"v":1,"ts":"2026-12-14T02:01:03.425Z","event":"http.completed","event_id":"11111111111111111111111111111111","env":"prod","release":"a13b902","source":"api","level":"ERROR","outcome":"failed","request_id":"ab00112233445566778899aabbccddee","operation_id":"cd00112233445566778899aabbccddee","duration_ms":3021,"code":"storage.timeout","error":{"type":"timeout","site":"S3Store.put","fingerprint":"0189beec168f1d451fb0fa01debeb6f8"},"attrs":{"method":"PUT","route":"/api/uploads/{id}/parts/{index}","status":503}}
```

```json
{"v":1,"ts":"2026-12-14T02:01:08.105Z","event":"upload.published","event_id":"22222222222222222222222222222222","env":"prod","release":"a13b902","source":"api","level":"INFO","outcome":"success","request_id":"ef00112233445566778899aabbccddee","operation_id":"cd00112233445566778899aabbccddee","attrs":{"kind":"replacement","mode":"encrypted"}}
```

예시의 상태와 오류 위치는 설명용이다. 웹 보고는 미등록 필드를 거절한다. 소비자는 같은 버전에서 추가된 선택 필드를 무시한다. 의미·단위·필수 필드 변경 시 버전을 올린다.

## 어디서 무엇을 남기는가

| 이벤트 | 발생 지점과 단위 | 허용하는 attrs |
|---|---|---|
| `server.started` | 내장 웹 서버가 포트를 연 시점. [미디어 검사](../scripts/media-check.sh)도 이 값으로 접속한다. | `port` |
| `http.completed` | API 요청 종료마다 계측. 정적 파일과 지표 수집 제외 | `method`, `route`(등록된 경로 템플릿 또는 `unknown`), `status` |
| `auth.result` | 로그인·가입·로그아웃·요청 제한 판정. 비밀번호 오류와 없는 계정은 같은 코드 | `action` |
| `upload.published` | [UploadPublication](../backend/src/main/java/io/crypcloud/transfer/command/UploadPublication.java)에서 원본이 처음 활성화되고 커밋된 시점 | `kind`(new/replacement), `mode`(plain/encrypted) |
| `upload.closed` | 미완료 업로드가 취소·만료·경합 패배로 종료된 최초 전이 | `reason`(user/expired/conflict) |
| `library.changed` | [LibraryEvent](../backend/src/main/java/io/crypcloud/library/LibraryEvent.java)를 커밋 후 종류별로 요약. 원본 PUBLISHED는 위에서만 처리 | `kind`, `files`, `folders`(종류 내 중복 제거 건수) |
| `storage.completed` | ObjectStore 호출 단위. SDK 내부 재시도는 한 호출에 포함 | `backend`(local/s3), `action`(read/write/delete) |
| `encoding.finished` | 서버 작업 종료당 한 번. 일부 높이만 게시되면 API 상태 failed와 함께 outcome partial로 기록 | `requested`, `completed`(개수), `state` |
| `cleanup.finished` | 비어 있지 않은 정리 계획당 한 번. 보류가 있으면 WARN | `deleted`, `deferred`(개수) |
| `usage.write_failed` | 성공한 요청의 별도 활동 집계가 실패했을 때 | `action`(activity/download) |
| `web.failure` | React 오류 경계, 미처리 예외, 브라우저 작업의 최종 실패 | v1은 `stage`, `site`, v2는 `first`, `site` |
| `web.recovered` | 대체 변환 후 사본 게시 성공 | `first`, `site` |

[트랜잭션 수집기](../backend/src/main/java/io/crypcloud/library/projection/TransactionEvents.java)의 커밋 전 단계에서는 ID를 제거한 요약만 준비하고, 커밋 후 콜백으로 전달한다. 이때 실패해도 요청 결과를 바꾸지 않는다. 이미 활성화된 원본의 확정 재호출, 롤백, 재생 사본은 원본 게시로 세지 않는다. 경합 패배 시 취소가 커밋되고 요청은 409가 될 수 있다. 두 결과를 별도로 기록한다.

### 브라우저 작업의 첫 실패와 최종 결과

웹 보고 본문 버전과 서버 이벤트 버전은 독립적이다. 기존 `{"v":1,"site":"VERIFY_PART"}`도 받는다. v2는 `{"v":2,"first":"AAC_UNSUPPORTED","site":"FFMPEG_RECOVERED"}`처럼 최초 실패와 최종 결과를 한 번에 보낸다. 대체 경로가 없으면 두 코드가 같다. 서버가 허용 목록 외의 값과 추가 필드를 거절한다.

| 코드 | 확인한 단계 |
|---|---|
| `FILE_READ`, `DOWNLOAD`, `VERIFY_PART` | 로컬 파일 읽기, 원본 정보·조각 받기, 검증 정보·해시·길이 검사 |
| `MANIFEST`, `DECRYPT`, `PADDING` | 매니페스트 열기와 인증, 조각 복호화, 원본 패딩 검사 |
| `ENCRYPT`, `UPLOAD`, `PUBLISH` | 원본 암호화, 재시도 정책 적용 후 조각 전송 실패, 원본 게시 |
| `ANALYZE`, `VIDEO_WORKER`, `CRYPTO_WORKER` | 컨테이너·트랙 분석, 영상 워커 시작·동작, 암호화 워커 시작·동작 |
| `WEBCODECS_MISSING`, `DECODE_UNSUPPORTED`, `AVC_UNSUPPORTED`, `AAC_UNSUPPORTED` | 필요한 API 없음, 입력 디코딩 미지원, H.264 영상·AAC 오디오 인코딩 미지원 |
| `CONVERSION_SETUP`, `CONVERSION_RUN` | 더 좁은 원인을 확인할 수 없는 변환 준비·실행 오류 |
| `REMUX`, `SEGMENT_SIZE`, `SEGMENT_TIME` | MP4 재포장, 구간 크기·대기열 한도, 시간표·키프레임·구간 수 검증 |
| `FFMPEG_LOAD`, `FFMPEG_MEMORY`, `FFMPEG_RUN`, `FFMPEG_OUTPUT` | 대체 모듈 로딩, 메모리 예산, 변환 실행, 출력 검사와 분할 |
| `COPY_RESERVE`, `COPY_ENCRYPT`, `COPY_UPLOAD`, `COPY_PUBLISH`, `COPY` | 사본 예약, 암호화, 재시도 정책 적용 후 조각 전송 실패, 확정, 기타 사본 처리 |
| `RANGE`, `SERVICE_WORKER`, `MEDIA_SOURCE` | 원본 범위 읽기, 서비스 워커 연결, MediaSource 처리 |
| `HLS_INIT`, `DASH_INIT`, `SEGMENT_LOAD`, `PLAYBACK`, `SEEK` | HLS·DASH 초기화, 재생 구간 로드, 일반 재생, 탐색 중 오류 |
| `FFMPEG_RECOVERED` | 대체 변환으로 사본 게시까지 성공한 경우의 최종 코드 |

Grafana Explore에서 복구와 실패를 나눠 조회한다. `web.recovered`는 지문과 오류 카운터를 만들지 않는다. 6초 이내에 다른 작업도 끝나면 그 보고는 생략될 수 있으므로 전체 변환의 성공률로 해석하지 않는다.

```logql
{service_name="crypcloud", source="web"} | json | event="web.recovered" | attrs_site="FFMPEG_RECOVERED"
{service_name="crypcloud", source="web"} | json | event="web.failure" | attrs_first="CONVERSION_RUN" | attrs_site="FFMPEG_LOAD"
```

### 오류를 묶고 알리는 기준

- `invalid/denied/missing/conflict`와 낙관적 잠금 충돌은 거절로 분류한다. 409만으로 용량 부족을 추정하지 않는다. 원인 지점에서 확정할 수 있는 경우에만 `quota.exceeded` 같은 세부 코드를 부여한다.
- 미처리 예외, 저장소 장애, 변환 실패 등은 가장 바깥 요청 또는 작업 종료 이벤트 하나에 지문을 붙인다. 하위 저장소 실패는 시간과 사유만 남긴다. 백그라운드에서 복구를 마친 실패도 반복되면 별도 지표로 감지한다.
- 지문은 `source|event|code|type|site`의 UTF-8 SHA-256 앞 32자리 16진수다. type은 등록한 예외 분류, site는 첫 자사 클래스·메서드 또는 웹 위치 코드다. 미등록 값은 `unknown`으로 제한한다. 줄 번호, 메시지, 요청 번호, 배포 버전은 제외한다.
- Loki에서 지문별 발생 추이와 대표 요청을 확인한다. 같은 이벤트가 다시 전달될 수 있으므로 정확한 건수 조사에는 event_id로 중복을 제거한다. 해결과 재발을 장기 추적하는 별도 이슈 저장소는 두지 않는다.
- [Prometheus 규칙](../monitoring/rules.yml)은 API 100건 이상에서 5분간 5xx 비율 2% 초과, 같은 서버 이벤트·코드의 10분간 5회 이상 증가, 사용량 기록 실패, 진단 큐 유실과 앱 수집 중단을 감지한다. Grafana의 알림 패널에서 조회한다. 메일이나 메신저 전송은 구성하지 않는다.

## 지표와 대시보드

| 화면 | 계산 방법과 주의점 |
|---|---|
| 관리자 사용량 | 가입·현재 용량·파일 수는 기존 조회를 사용한다. 기간 활성 계정은 기간 내 고유 계정 수다. 일별 활성 수를 더하지 않는다. `usage_start` 이전은 미수집으로 표시한다. |
| 다운로드 | [StorageActivity](../backend/src/main/java/io/crypcloud/security/StorageActivity.java)가 기록한 200 조각 GET의 Content-Length 합계다. 재시도와 재생도 들어가며 사용자 기기에 저장된 바이트나 완주 횟수를 뜻하지 않는다. 집계 실패 알림이 발생한 구간에는 누락될 수 있다. |
| API 품질 | `http_requests_total{route,method,status_class}`의 5xx 증가량 / 전체 증가량. `http_request_duration_seconds`의 버킷별 증가율을 인스턴스 간 합산해 경로별 p95를 구한다. |
| 업로드 | `upload_terminal_total{result}`의 published / (published + expired + conflict). 사용자 취소는 따로 보여 준다. 종료 시점 기준 비율이므로 진행 중인 건은 제외한다. 정확한 게시 건수는 [LibraryWrites](../backend/src/main/java/io/crypcloud/library/command/publication/LibraryWrites.java)의 기존 집계에서 읽는다. |
| 저장소와 영상 | `storage_duration_seconds{backend,action,outcome}`, `encoding_queue_depth`, `encoding_wait_seconds`, `encoding_jobs_total{outcome}`, `cleanup_deferred_total`로 병목과 부분 성공을 구분한다. |
| 수집 상태 | `usage_write_failures_total`, `telemetry_dropped_total{reason}`, `telemetry_queue_depth`, Prometheus의 마지막 수집 시각을 함께 확인한다. 수집 공백과 분모 0은 값 없음으로 처리한다. |

지표 이름은 Prometheus 노출 기준이다. 시간 버킷은 API에 5 ms부터 30 s까지 둔다. 저장소·영상 대기는 타이머의 횟수와 합계를 제공한다. 라벨 값은 등록된 열거형으로 제한한다. ID·지문·원시 경로·예외 메시지는 지표나 Loki 인덱스 라벨로 쓰지 않는다. Loki는 환경·서비스·출처·레벨만 인덱싱한다.

추후 재개율이나 시작일별 완료율에 정확한 분모가 필요하면 예약과 종료 트랜잭션에서 별도 통계 행을 갱신한다. 예약당 내부 키 하나에 시작일·최종 결과·재개 여부만 두고 최초 종료 전이만 반영한다. 단순 조각 재전송과 명시적 재개를 구분한다. 외부 분석 저장소로 유실 없이 전달해야 할 때는 같은 트랜잭션에 outbox 행을 추가하고 소비자가 event_id 고유 제약으로 중복을 제거한다.

## 수집 범위와 운영 한도

- **민감 정보** — 평문과 암호문 모두 파일명·폴더명·검색어·본문·매니페스트·키 확인값·해시를 수집하지 않는다. 계정명·계정/파일/버전/객체 ID·IP·쿠키·토큰·헤더 원문·URL·쿼리·SQL 바인딩·저장소 경로·FFmpeg 출력을 제외한다. 전체 예외, 브라우저 스택, 화면 녹화도 제외한다. 서버의 일반 프레임워크 로그는 WARN 이상 시각·레벨·로거 이름과 예외 클래스명만 표준 오류에 쓴다. 시작 실패 진단 시 메시지가 제한된다. 배포 환경의 프록시 로그는 따로 점검한다.
- **웹 보고** — 기본값은 끔이다. 운영자가 `WEB_DIAGNOSTICS=true`를 설정하고 로그인한 사용자가 동영상 설정에서 전송에 동의한 경우에만 현재 탭에서 전송한다. 새로고침·로그아웃으로 동의가 해제된다. [수집 API](../backend/src/main/java/io/crypcloud/observability/WebReports.java)는 기존 세션과 CSRF 검사를 적용하고 `POST /api/telemetry`로 보고 버전과 지정한 코드만 받는다. 서버가 나머지 필드를 채운다. 클라이언트는 6초에 한 건, 서버는 세션당 1분에 10건, 본문 1 KiB로 제한한다. 수락 202, 잘못된 형식 400, 비활성화 404, 크기 초과 413, 횟수 초과 429로 응답한다. 수집 요청은 일반 API 지표와 활동 통계에서 분리하고 실패 시 재시도하지 않는다.
- **부하** — 기본적으로 실패·경고·작업 종료는 모두 출력 대상으로 삼고 일반 HTTP 성공은 1%만 남긴다. 조각·진행률 조회·저장소 성공은 지표만 남긴다. 거절은 사유별 분당 최초 10건까지 남긴다. 2초 이상 걸린 요청은 표본과 무관하게 기록한다. 2,048건 큐 중 256건은 WARN/ERROR용으로 확보한다. 가득 차면 대기 없이 버리고 독립 카운터를 올린다. 로깅 실패를 같은 큐에 다시 기록하지 않는다. 이 정책은 DB 감사·업로드 정산에는 적용하지 않는다.
- **보존** — 앱 컨테이너 로그와 선택형 이벤트 파일은 각각 20 MiB × 5개로 순환한다. Loki 상세 로그는 14일, Prometheus 지표는 90일간 보관한다. 기존 감사·사용량 데이터에는 이 삭제 주기가 적용되지 않는다.

## 검증

[서버 검사](../backend/src/test/java/io/crypcloud/observability/ObservabilityTest.java)는 오류 원문 제외, 요청 번호, 예외 전파, 진단 입력 제한과 별도 지표 포트를 검사한다. [전송 테스트](../backend/src/test/java/io/crypcloud/transfer/command/TransferTest.java)는 같은 확정 요청을 두 번 보내 게시 카운터가 한 번만 증가함을 확인한다. [웹 테스트](../web/src/api/diagnostics.test.ts)는 동의 전 송신 차단과 수집 실패 격리를 확인한다.

배포 확인 시 테스트 원본을 업로드한 뒤 Grafana에서 `upload.published`와 `upload_terminal_total`을 확인한다. 검색 결과에 원본 이름·매니페스트·쿠키가 없어야 한다. 수집기를 중단해도 앱이 동작하는지, 재시작하면 새 이벤트를 읽는지 확인한다.
