# 로깅과 오류 추적 설계

**제안 단계** · 기본 배포는 [Spring Boot 단일 프로세스와 PostgreSQL](architecture.md)을 유지한다. 첫 목표는 사용자가 알려 준 요청 번호로 실패 원인을 찾고, 배포 후 오류율과 처리 시간을 비교하며, 관리자 화면의 사용량을 일관되게 설명하는 것이다. 아래 이벤트, 헤더, 수집 API와 보존 기간은 도입할 사양이다.

## 질문에 따라 기록을 선택한다

| 질문 | 기준 데이터 | 보장 범위 |
|---|---|---|
| 어제 몇 명이 활동했고 원본을 몇 건 올렸나? | 기존 [Usage](../backend/src/main/java/io/crypcloud/account/query/Usage.java), `usage_day`, `usage_start` | UTC 기준 계정별 집계. 원본 게시와 업로드 건수는 함께 커밋한다. |
| 누가 계정을 정지했나? | 기존 `account_audit`와 관리자 조회 API | 행위자와 대상 식별자는 감사 저장소에 둔다. 새 관리 명령도 변경과 감사 행을 한 트랜잭션으로 기록한다. |
| 어느 API가 느리고 저장소가 얼마나 자주 실패하나? | Micrometer 카운터·히스토그램·게이지 | 프로세스에서 표본 추출 전에 전수 측정한다. 재시작과 수집 공백은 대시보드에 표시한다. |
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
    Stdout -. 수집기 .-> Logs[로그 검색과 오류 그룹]
    Safe --> Meter[Micrometer]
    Meter -. 내부망 수집 .-> Prom[Prometheus와 알림]
```

기본 설치에서는 컨테이너 로그 회전만 설정해 요청 번호로 검색할 수 있게 한다. 장기 검색이 필요하면 별도 Compose 프로필에서 수집기가 JSON을 Loki로 보내고 Prometheus가 내부 관리 포트의 지표를 읽는다. Grafana에서 지표의 시간대·경로·배포 버전으로 로그를 좁힌다. 애플리케이션은 수집기 연결을 기다리지 않는다. 운영자 검색 권한과 서비스 내 계정 관리자 권한을 분리한다.

## 한 작업을 따라가는 방법

1. **요청** — Spring Security 앞의 서블릿 필터가 API 요청마다 무작위 128비트 `request_id`를 발급하고 응답 시작 전에 `X-Request-Id`를 설정한다. 외부에서 받은 동명 헤더는 무시한다. 로그인 거절, CSRF 실패, 429와 5xx에도 적용한다. [웹 전송 코드](../web/src/api/http.ts)의 `ApiError`에 번호를 보관하고 오류 화면에서 복사할 수 있게 한다.
2. **여러 요청** — 최초 업로드 예약이나 인코딩 접수 시 서버가 별도의 무작위 `operation_id`를 만든다. 업로드는 준비 중인 버전에, 인코딩은 작업 상태에 연결한다. 재개·조각·확정 요청은 권한 확인 후 기존 상태에서 번호를 읽는다. 진단만을 위해 조각마다 DB를 추가 조회하지 않는다. 연결할 상태가 없으면 요청 번호만 남긴다. 작업 종료 후 매핑은 재시도 허용 기간까지만 둔다.
3. **실행 경계** — 요청 속성에 문맥을 두고 MDC에는 허용한 번호만 복사한다. 비동기 작업은 제출 시 불변 문맥을 전달하고 종료 시 이전 값을 복원한다. 예약 작업은 실행마다 새 작업 번호를 발급한다. 오류 재디스패치와 비동기 완료 콜백은 동일 요청 속성으로 중복 종료를 방지한다.
4. **최종 판정** — [FailureAdvice](../backend/src/main/java/io/crypcloud/security/FailureAdvice.java)와 보안 핸들러는 사유 코드만 설정한다. 요청 종료 지점이 최종 상태와 단조 시계로 잰 시간을 한 번 기록한다. 미처리 예외는 전파 전에 안전한 분류를 보존하고 응답이 이미 시작됐다면 실제 상태와 별개로 전송 실패를 표시한다. 같은 예외를 서비스·컨트롤러·필터마다 보고하지 않는다.

예를 들어 조각 PUT이 저장소 시간 초과로 실패하고 재시도 후 확정되면 요청 번호는 세 개, 작업 번호는 하나다. 첫 요청 번호로 오류를 찾고 작업 번호로 게시 성공을 확인한다. HTTP 실패는 1회, 조각 요청은 2회, 게시된 원본은 1건이다. 성공한 조각 로그가 생략돼도 지표에는 두 시도가 남는다.

## 이벤트 계약 v1

UTF-8 JSON 객체 하나를 한 줄에 쓴다. 최대 4 KiB다. 공통 필드와 이벤트별로 정의한 `attrs`만 직렬화한다. 선택 필드는 값이 없으면 생략한다.

| 필드 | 형식과 의미 |
|---|---|
| `v`, `event`, `event_id` | 정수 1, 아래 고정 이벤트명, 발생 시 만든 소문자 32자리 16진수 난수. 수집기 재전송 시 유지한다. |
| `ts`, `env`, `release`, `source` | 서버 UTC 시각(RFC 3339 밀리초), 배포 환경, 빌드 식별자, `api/worker/web`. 웹은 서버 수신 시각과 검증한 웹 빌드 번호를 쓴다. |
| `level`, `outcome` | `INFO/WARN/ERROR`, `success/rejected/failed/cancelled/partial`. 예상된 거절과 사용자 취소는 INFO, 복구 가능한 지연과 일부 성공은 WARN, 처리되지 않은 실패는 ERROR다. |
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

예시의 상태와 오류 위치는 설명용이다. 생산자는 알 수 없는 필드를 차단하고 소비자는 같은 버전에서 추가된 선택 필드를 무시한다. 의미·단위·필수 필드 변경 시 버전을 올린다. 서버의 이벤트별 record와 웹의 Zod 스키마에 동일한 정상·거절 예제를 테스트한다.

## 어디서 무엇을 남기는가

| 이벤트 | 발생 지점과 단위 | 허용하는 attrs |
|---|---|---|
| `http.completed` | API 요청 종료마다 계측. 정적 파일과 지표 수집 제외 | `method`, `route`(등록된 경로 템플릿 또는 `unknown`), `status` |
| `auth.result` | 로그인·가입·로그아웃·요청 제한 판정. 비밀번호 오류와 없는 계정은 같은 코드 | `action` |
| `upload.published` | [UploadPublication](../backend/src/main/java/io/crypcloud/transfer/command/UploadPublication.java)에서 원본이 처음 활성화되고 커밋된 시점 | `kind`(new/replacement), `mode`(plain/encrypted) |
| `upload.closed` | 미완료 업로드가 취소·만료·경합 패배로 종료된 최초 전이 | `reason`(user/expired/conflict) |
| `library.changed` | [LibraryEvent](../backend/src/main/java/io/crypcloud/library/LibraryEvent.java)를 커밋 후 종류별로 요약. 원본 PUBLISHED는 위에서만 처리 | `kind`, `files`, `folders`(종류 내 중복 제거 건수) |
| `storage.completed` | ObjectStore 호출 단위. SDK 내부 재시도는 한 호출에 포함 | `backend`(local/s3), `action`(read/write/delete) |
| `encoding.finished` | 서버 작업 종료당 한 번. 일부 높이만 게시되면 API 상태 failed와 함께 outcome partial로 기록 | `requested`, `completed`(개수), `state` |
| `cleanup.finished` | 정리 작업 실행당 한 번. 보류가 있으면 WARN | `deleted`, `deferred`(개수) |
| `usage.write_failed` | 성공한 요청의 별도 활동 집계가 실패했을 때 | `action`(activity/download) |
| `web.failure` | React 오류 경계, 미처리 예외, 워커 실패, 다운로드 검증 실패, 재생 시작 실패 | `stage`, `site`(빌드에 등록한 위치 코드) |

[트랜잭션 수집기](../backend/src/main/java/io/crypcloud/library/projection/TransactionEvents.java)의 커밋 전 단계에서는 ID를 제거한 요약만 준비하고, 커밋 후 콜백으로 전달한다. 이때 실패해도 요청 결과를 바꾸지 않는다. 이미 활성화된 원본의 확정 재호출, 롤백, 재생 사본은 원본 게시로 세지 않는다. 경합 패배 시 취소가 커밋되고 요청은 409가 될 수 있다. 두 결과를 별도로 기록한다.

### 오류를 묶고 알리는 기준

- `invalid/denied/missing/conflict`와 낙관적 잠금 충돌은 거절로 분류한다. 409만으로 용량 부족을 추정하지 않는다. 원인 지점에서 확정할 수 있는 경우에만 `quota.exceeded` 같은 세부 코드를 부여한다.
- 미처리 예외, 저장소 장애, 변환 실패 등은 가장 바깥 요청 또는 작업 종료 이벤트 하나에 지문을 붙인다. 하위 저장소 실패는 시간과 사유만 남긴다. 백그라운드에서 복구를 마친 실패도 반복되면 별도 지표로 감지한다.
- 지문은 `source|event|code|type|site`의 UTF-8 SHA-256 앞 32자리 16진수다. type은 등록한 예외 분류, site는 첫 자사 클래스·메서드 또는 웹 위치 코드다. 미등록 값은 `unknown`으로 제한한다. 줄 번호, 메시지, 요청 번호, 배포 버전은 제외한다.
- 검색 시 환경·지문별로 event_id 중복을 제거해 최초·최근 시각, 건수, 배포별 추이와 대표 요청 번호를 보여 준다. 해결 시각 이후 새 발생이 있으면 재발로 연다. 해결 상태가 필요해지면 운영 저장소에 환경·지문·해결 시각만 별도 보관한다.
- 초기 알림은 5분간 API 100건 이상에서 5xx 비율 2% 이상, 10분간 같은 서버 지문 5회 이상, 집계 실패나 진단 큐 유실 발생으로 구분한다. 저트래픽에서도 반복 실패를 확인한다. 동일 원인은 30분간 묶고 안정화 후 해제한다. 웹 보고만으로 긴급 호출하지 않는다.

## 지표와 대시보드

| 화면 | 계산 방법과 주의점 |
|---|---|
| 관리자 사용량 | 가입·현재 용량·파일 수는 기존 조회를 사용한다. 기간 활성 계정은 기간 내 고유 계정 수다. 일별 활성 수를 더하지 않는다. `usage_start` 이전은 미수집으로 표시한다. |
| 다운로드 | [StorageActivity](../backend/src/main/java/io/crypcloud/security/StorageActivity.java)가 기록한 200 조각 GET의 Content-Length 합계다. 재시도와 재생도 들어가며 사용자 기기에 저장된 바이트나 완주 횟수를 뜻하지 않는다. 집계 실패 구간에는 누락 가능성을 표시한다. |
| API 품질 | `http_requests_total{route,method,status_class}`의 5xx 증가량 / 전체 증가량. `http_request_duration_seconds`의 버킷별 증가율을 인스턴스 간 합산해 경로별 p50·p95·p99를 구한다. |
| 업로드 | `upload_terminal_total{result}`의 published / (published + expired + conflict). 사용자 취소는 따로 보여 준다. 종료 시점 기준 비율이므로 진행 중인 건은 제외한다. 정확한 게시 건수는 [LibraryWrites](../backend/src/main/java/io/crypcloud/library/command/publication/LibraryWrites.java)의 기존 집계에서 읽는다. |
| 저장소와 영상 | `storage_duration_seconds{backend,action,outcome}`, `encoding_queue_depth`, `encoding_wait_seconds`, `encoding_jobs_total{outcome}`, `cleanup_deferred_total`로 병목과 부분 성공을 구분한다. |
| 수집 상태 | `usage_write_failures_total`, `telemetry_dropped_total{reason}`, `telemetry_queue_depth`, 마지막 수집 시각을 함께 표시한다. 수집 공백과 분모 0은 값 없음으로 처리한다. |

지표 이름은 Prometheus 노출 기준이다. 시간 버킷은 API와 저장소에 5 ms부터 30 s, 영상 작업 대기는 1 s부터 1 h까지 두고 실측 후 조정한다. 라벨 값은 등록된 열거형으로 제한한다. ID·지문·원시 경로·예외 메시지는 지표나 Loki 인덱스 라벨로 쓰지 않는다. Loki는 환경·서비스·출처·레벨만 인덱싱한다.

추후 재개율이나 시작일별 완료율에 정확한 분모가 필요하면 예약과 종료 트랜잭션에서 별도 통계 행을 갱신한다. 예약당 내부 키 하나에 시작일·최종 결과·재개 여부만 두고 최초 종료 전이만 반영한다. 단순 조각 재전송과 명시적 재개를 구분한다. 외부 분석 저장소로 유실 없이 전달해야 할 때는 같은 트랜잭션에 outbox 행을 추가하고 소비자가 event_id 고유 제약으로 중복을 제거한다.

## 수집 범위와 운영 한도

- **민감 정보** — 평문과 암호문 모두 파일명·폴더명·검색어·본문·매니페스트·키 확인값·해시를 수집하지 않는다. 계정명·계정/파일/버전/객체 ID·IP·쿠키·토큰·헤더 원문·URL·쿼리·SQL 바인딩·저장소 경로·FFmpeg 출력을 제외한다. 전체 예외, 브라우저 스택, 화면 녹화도 제외한다. [ServerEncoder](../backend/src/main/java/io/crypcloud/transfer/command/ServerEncoder.java)의 Throwable 출력부터 교체한다. 서블릿 컨테이너·ORM·SDK·프록시의 기본 오류 출력도 점검하고 수집기는 스키마를 통과한 이벤트만 전달한다.
- **웹 보고** — 기본값은 끔이다. 운영자가 활성화하고 사용자가 동의한 경우 로그인 후 `POST /api/telemetry`로 한 건씩 전송한다. [기존 세션·계정·CSRF 검사](api.md)를 적용한다. 입력은 예를 들어 `{"v":1,"build":"a13b902","stage":"download","site":"verifyPart","code":"integrity.failed"}`다. 등록된 조합만 허용하며 서버가 공통 필드를 만든다. 보고 요청 자체의 번호와 원래 실패 요청을 혼동하지 않도록 원래 번호는 오류 화면에서만 제공한다. 분당 세션당 10건, 본문 1 KiB로 제한하고 정상 수락은 202, 잘못된 형식은 400, 초과는 413 또는 429로 응답한다. 수집 요청은 일반 API 지표·활동 통계에서 분리하고 실패 시 재보고·재시도하지 않는다.
- **부하** — 기본적으로 실패·경고·작업 종료는 모두 출력 대상으로 삼고 일반 HTTP 성공은 1%만 남긴다. 조각·진행률 조회·저장소 성공은 지표만 남긴다. 거절은 사유별 분당 최초 10건까지 남긴다. 2초 이상 걸린 요청은 표본과 무관하게 기록한다. 2,048건 큐 중 256건은 WARN/ERROR용으로 확보한다. 가득 차면 대기 없이 버리고 독립 카운터를 올린다. 로깅 실패를 같은 큐에 다시 기록하지 않는다. 이 정책은 DB 감사·업로드 정산에는 적용하지 않는다.
- **보존** — 초기값은 컨테이너당 20 MiB × 5개 순환, 중앙 상세 로그 14일, 오류 그룹 요약 90일, 운영 지표 90일이다. 요약에는 요청·작업 번호를 보관하지 않는다. 외부 전송은 기본 비활성화하고 중앙 수집 시 접근 제한과 전송 암호화를 적용한다. 기존 감사·사용량 데이터는 이 삭제 주기에서 제외한다.

## 구현 순서와 인수 조건

1. **공통 계약과 서버 오류** — 업무 모듈을 참조하지 않는 `observability` 모듈에 타입과 출력기를 둔다. 사용하는 모듈의 allowedDependencies를 갱신하고 [경계 테스트](../backend/src/test/java/io/crypcloud/ModulesTest.java)를 실행한다. 401·403·409·429·500, 예외 재디스패치에서 요청 번호 일치와 종료 계측 1회를 확인한다. 파일명·비밀번호·개행을 섞은 예외가 표준 출력과 표준 오류 어디에도 노출되지 않는지 검사한다.
2. **업무 이벤트와 지표** — PostgreSQL 통합 테스트에서 동일 확정 재시도, 경합 패배, 롤백, 재생 사본, 일부 인코딩 실패와 UTC 자정 경계를 검증한다. 수집기 중단·큐 포화 시 파일 처리 결과와 감사 기록이 유지되고 유실 지표가 증가해야 한다. 조각 전송 부하 테스트에서 도입 전후 p95와 로그 발생량을 비교한다.
3. **운영 화면과 웹 진단** — 지표·로그 수집 프로필과 알림을 검증하고 웹 수집 API를 [OpenAPI 계약](api.md)에 추가한다. 동의 전 송신 0건, 미등록 필드 거절, 초과 요청 제한, 실패 보고 루프 방지, 배포 간 동일 지문과 해결 후 재발을 테스트한다. 표본율·임계치·보존 기간은 실제 트래픽과 디스크 예산에 맞춰 확정한다.
