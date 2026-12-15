# API 설계

[OpenAPI 명세](../web/openapi.json)가 경로, 요청 형식과 응답 필드의 기준이다. [Orval 클라이언트](../web/src/api/generated/client.ts)는 이 명세로 생성한다. [HTTP 전송 코드](../web/src/api/http.ts)는 세션 헤더와 오류를 처리하고 [Zod 스키마](../web/src/api/schemas.ts)는 목록과 복호화한 매니페스트 등의 형태를 검사한다.

## 세션과 권한

API 응답의 `X-Request-Id`는 서버에서 생성한 진단용 번호다. 오류를 문의할 때 사용한다. 세션의 `diagnostics`는 서버가 [웹 진단 보고](logging.md)를 받는지 나타낸다. 전송에 동의한 로그인 사용자만 `POST /api/telemetry`에 버전과 위치 코드를 보낸다.

1. `GET /api/session`으로 세션과 CSRF 토큰을 얻는다. `POST /api/login`은 username과 password를 폼 형식으로 받는다.
2. 로그인 후 세션을 다시 읽는다. 웹 앱은 계정 ID가 있으면 `X-Account`를 보내고 GET 이외의 요청에는 `X-CSRF-TOKEN`을 붙인다. 진단 요청에서는 동의한 계정과 현재 계정이 일치할 때만 전송하고 세션과 CSRF 보호를 유지하면서 `X-Account`와 `Referer`는 제외한다. 요청은 같은 출처로 제한하며 응답 캐시를 사용하지 않는다.
3. 개인 저장소 API는 로그인한 소유자 범위에서 동작한다. 관리자는 `/api/admin/` 아래에서 계정, 세션 종료, 통계와 감사 이력을 다룬다. `POST /api/logout`으로 세션을 종료한다.

## 주요 요청

| 작업 | 경로와 의미 |
|---|---|
| 키 확인값 등록 | `POST /api/key-check`로 저장소 ID를 암호화한 값을 등록한다. |
| 목록 | `GET /api/library`는 폴더별 파일 또는 휴지통 페이지를 반환한다. |
| 파일 변경 | `PUT /api/files/{id}`로 표시 정보를 바꾼다. `POST /api/files/move`는 여러 파일을 이동한다. |
| 이전 버전 | `GET /api/files/{id}/versions`로 조회하고 `POST /api/files/{id}/versions/{version}/restore`로 복원한다. |
| 업로드 | `POST /api/uploads`로 시작하고 `PUT /api/uploads/{id}/parts/{index}`로 바이너리와 X-SHA256을 보낸다. `POST /api/uploads/{id}/commit`으로 확정한다. |
| 진행률과 취소 | `GET /api/uploads/{id}`와 `DELETE /api/uploads/{id}`를 사용한다. |
| 다운로드 | `GET /api/versions/{id}`에서 매니페스트와 해시 목록을 읽고 `GET /api/versions/{id}/parts/{index}`로 조각을 받는다. |
| 재생 사본 | `/api/versions/{id}/playback`은 GET, POST, DELETE를 지원한다. |
| 비암호화 영상 변환 | `POST /api/versions/{id}/encoding`에 높이 배열을 보낸다. `GET /api/versions/{id}/encoding/{job}`으로 진행률을 확인하고 같은 주소에 DELETE로 취소를 요청한다. |

본문 `[0,360,720,1080]`에서 0은 원본 높이의 기본 MP4다. 필요한 값만 중복 없이 보낸다. 서버는 현재 사용자가 소유한 활성 비암호화 원본만 허용한다. 응답은 작업 ID `job`, 진행률 `progress`(0~1), 게시한 높이 목록 `completed`, 상태 `state`를 담는다. 상태는 `queued`, `running`, `done`, `failed`, `cancelled` 중 하나다. 일부만 성공한 작업은 `failed`이고 게시된 사본은 유지된다.

파일 ID는 논리 항목을, 업로드 ID는 준비 중인 버전을 가리킨다. 교체 요청은 대상 파일 ID와 예상 revision을 함께 보낸다. [파일 전송 구조](file-transfer.md)에 전송 재시도와 게시 절차를 설명했다.

## 두 가지 페이지 조회

- **폴더 탐색**은 한 번에 최대 200개를 받는다. 첫 요청은 `GET /api/library?trash=false`이며 하위 폴더는 folder를 지정한다. 다음 요청은 마지막 행의 modified와 id를 각각 before와 after로 넘긴다.
- **전체 검색**은 `GET /api/search-index`에서 객체 ID 순으로 1,000개씩 받는다. 같은 ID의 폴더와 파일은 함께 반환한다. 다음 페이지에는 응답의 next를 after로 보낸다. 첫 페이지의 boundary를 다음 동기화의 since로 사용한다. 여러 페이지를 읽는 사이의 변경도 다시 확인한다.
- **폴더 트리**는 `directories=true`로 별도 동기화한다. 클라이언트는 ID로 항목을 갱신하고 removedFiles와 removedFolders를 제거한다. 검색어와 복호화한 이름은 기기에서 비교한다.

## 오류와 계약 갱신

400은 입력값, 401은 로그인 상태, 403은 권한과 CSRF 토큰을 확인한다. 404는 대상이 없거나 접근할 수 없는 경우다. 409는 revision 충돌이나 용량 부족일 수 있으므로 상태와 한도를 다시 조회한다. 요청 제한 응답에서는 Retry-After 값을 확인한다.

로컬 서버에 `API_DOCS=true`를 설정하고 현재 로컬 admin 비밀번호를 `ADMIN_PASSWORD`로 제공한다. 저장소 루트에서 실행한다.

```sh
(cd web && npm run api && npm run typecheck)
git diff -- web/openapi.json web/src/api/generated
```

[동기화 스크립트](../web/sync-api.mts)는 로컬 API에 로그인해 `/v3/api-docs`를 읽는다. 기본 주소는 `http://127.0.0.1:8080`이고 로컬 주소를 API_ORIGIN으로 지정할 수 있다. 명세와 생성 코드를 함께 검토한다.
