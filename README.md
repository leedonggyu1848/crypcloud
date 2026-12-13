# CrypCloud

개인용 파일 저장소다. React 웹 앱과 Spring Boot API를 같은 출처에서 제공한다. 실행 앱은 `web/`에 있고 루트 [index.html](index.html)은 초기 UI 비교용 예시다.

웹 배포 서버와 실행 코드의 신뢰를 분리하는 [설치형 클라이언트 실험과 채택 결정](spikes/signed-client/README.md)을 별도로 기록했다.

## 시작하기

Java 21과 PostgreSQL 17을 기준으로 구성했다. Compose로 실행하면 호스트에 Java와 Node를 설치할 필요가 없다.

1. 루트에 `.env`가 없으면 `cp .env.example .env`로 만들고 `ADMIN_PASSWORD`, `DB_PASSWORD`에 서로 다른 값을 지정한다. 관리 비밀번호는 12자 이상, UTF-8 기준 72바이트 이하다.
2. 프로젝트 루트에서 `docker compose up --build`를 실행한다.
3. [로컬 앱](http://localhost:8080)에 `admin`과 설정한 비밀번호로 로그인한다. 첫 실행에서만 이 값으로 admin 계정을 만든다.
4. **키 관리**에서 키 파일을 저장하고 다시 열어 확인한다. 키 파일 비밀번호를 지정했다면 키를 열 때 그 비밀번호도 필요하다. 키를 별도 장소에 백업한다. 로그인 비밀번호로 키를 복구할 수 없다.

Compose는 호스트의 루프백에만 포트를 연다. 예시의 `COOKIE_SECURE=false`는 로컬 HTTP 개발용이다. 외부 배포 시 HTTPS와 `COOKIE_SECURE=true`를 사용하고 프록시에서 최대 32 MiB의 조각 요청을 허용한다. DB와 객체 저장소는 웹에 공개하지 않는다. 운영 전 로그인 시도 제한, 백업·복원, 부하와 키 관리 절차를 검증한다.

## 계정 운영

첫 실행과 V7 업그레이드 때만 `ADMIN_PASSWORD`로 admin을 생성한다. 먼저 DB와 객체 저장소를 함께 백업하고 기존 키 파일로 열 수 있는지 확인한다. 기존 소유자 `admin`과 저장소 UUID, 키 검증값, 사용량, 원본과 재생 사본을 유지한다. 새 회원에게는 서버가 별도 소유자 UUID를 발급한다. 로그인 아이디를 소유자 조회에 쓰지 않는다.

- 생성 후에는 DB의 비밀번호 해시를 사용한다. 재시작 전 `.env`의 `ADMIN_PASSWORD`를 제거해도 된다. 이 값을 바꿔도 계정 비밀번호는 바뀌지 않는다. OpenAPI 생성 도구에는 현재 로컬 admin 비밀번호를 별도로 전달한다.
- 비밀번호 변경은 로그인한 세션으로 `POST /api/password`에 JSON 필드 `oldPassword`, `password`와 세션의 `X-CSRF-TOKEN`을 보낸다. 12자 이상, UTF-8 72바이트 이하이며 공백만으로 구성할 수 없다. 앞뒤 공백도 비밀번호에 포함된다. 변경 직후 모든 기기에서 다시 로그인한다.
- admin 비밀번호를 잊었다면 서비스를 중지하고 DB를 백업한다. 신뢰하는 오프라인 환경에서 Spring의 `PasswordEncoderFactories.createDelegatingPasswordEncoder().encode`로 새 비밀번호 해시를 생성한다. DB 관리자가 바인드 매개변수로 `update account set password_hash=?, generation=generation+1, revision=revision+1 where login_id='admin' and account_role='ADMIN'`을 실행하고 딱 한 행이 바뀌었을 때만 커밋한다. 비밀번호와 해시가 명령 기록이나 로그에 남지 않도록 하고 재기동 후 로그인을 확인한다. 키 파일은 이 절차로 복구할 수 없다.
- 공개 가입은 기본적으로 꺼져 있다. 별도 테스트 환경에서 신규 설치와 업그레이드, 요청 제한과 저장소 격리를 검증한 뒤 운영자가 `SIGNUP_ENABLED=true`로 선택한다. 가입 화면에서 아이디와 비밀번호만 전송한다. 영문 대문자를 소문자로 바꾸며 소문자·숫자·밑줄·하이픈 3~32자를 허용한다. admin은 예약되어 있다. 회원은 USER 권한만 받는다.
- 로그인 실패와 가입 시도는 별도 집계한다. CSRF 통과 후 기본 300초(`AUTH_WINDOW_SECONDS`) 동안 연결 IP마다 40회(`AUTH_SOURCE_LIMIT`), 같은 연결 IP와 정규화한 아이디 조합마다 8회(`AUTH_LOGIN_LIMIT`)로 제한한다. 요청 중에는 자리를 예약하고 로그인 성공 시 반환한다. 첫 시도부터 고정된 구간이 끝나면 재시도할 수 있다. 429 응답의 `Retry-After`는 초 단위다. 카운터는 단일 프로세스 메모리에서 만료되며 재기동하면 초기화된다. 다른 IP의 실패만으로 계정 전체가 잠기지 않는다. 같은 NAT를 쓰면 한도를 공유하며 여러 IP로 분산된 시도는 각각 별도 집계한다.
- 기본 설정은 전달 헤더를 무시하고 직접 연결 IP를 사용한다. 역방향 프록시를 쓰면 모든 사용자가 프록시 IP 한도를 공유할 수 있다. 공개 전 앱 포트는 신뢰할 프록시에서만 접근하도록 방화벽으로 제한하고, 프록시가 외부의 Forwarded 및 X-Forwarded-* 헤더를 제거한 뒤 실제 연결 정보로 다시 쓰도록 한다. 원래 IP를 복원해야 한다면 이 경계에서만 Tomcat의 네이티브 전달 헤더 처리를 켜고 내부 프록시 목록은 실제 프록시 주소만 허용한다. 서로 다른 원본 IP의 카운터가 분리되는지 배포 환경에서 확인한다.
- admin의 개인 저장소에는 USER 권한이 적용된다. 관리 콘솔(`/#admin`)은 ADMIN 전용이다. 계정 정지·재활성화·세션 종료 시 이전 세션은 다음 요청부터 거부된다. 브라우저는 활성 탭에서 분마다 상태를 확인한다. 조치 사유에는 비밀번호, 키, 파일명을 적지 않는다. 한도는 바이트 단위이며 기본값은 `VAULT_BYTES`다. 원본 예약, 암호화 태그, 재생 사본과 썸네일이 포함되며 수거가 끝날 때까지 차감된다.

### 사용 통계

`GET /api/admin/usage`와 `GET /api/admin/accounts/{id}/usage`의 `from`, `to`는 UTC 날짜(YYYY-MM-DD)이며 양끝을 포함한다. 오늘까지 최대 366일을 조회한다. 현재 계정·정지 수, 휴지통 밖의 게시 파일 수, 예약 포함 사용량과 한도는 조회 시점 기준이다. 기간 가입은 새 USER만, 활동은 로그인 또는 저장소 요청에 성공한 고유 계정만 센다. 한 계정이 여러 날 활동해도 기간에는 한 번만 센다.

원본 완료는 게시 트랜잭션에서 버전당 한 번 기록한다. 재시도와 재생 사본 생성은 제외하며 삭제·복원·만료로 과거 완료 수가 바뀌지 않는다. 전송량은 성공한 원본 및 재생 조각 GET 응답 본문 바이트의 합이다. 재전송과 암호화 태그는 포함하고 헤더, 썸네일과 실패한 응답은 제외한다. 클라이언트의 저장 완료를 뜻하지 않는다. 성공 응답 후 활동 집계 DB 쓰기가 실패하면 경고를 남기고 응답은 유지한다. 해당 활동이나 전송량은 누락될 수 있다. 원본 완료 집계는 게시와 같은 트랜잭션에서 처리한다.

V8 마이그레이션 시점부터 집계한다. 그 전 날짜는 미수집이며 첫날은 수집 시작 시각 이후만 포함한다. 매일 UTC 00:05에 오늘과 이전 365일만 남기고 `usage_day`의 과거 집계를 삭제하며 `usage_start`를 갱신한다. 조기 삭제가 필요하면 서비스를 중지하고 같은 트랜잭션에서 기준 UTC 날짜 이전의 행을 삭제하고 수집 시작 시각을 해당 자정으로 전진시킨다. 통계에는 파일명, 경로, 콘텐츠, 키, 세션을 기록하지 않는다.

## 파일 접근 정책

| 상태 | 비암호화 파일 | 암호화 파일 |
|---|---|---|
| 로그인 전 | 이름, 원본, 썸네일, 영상 접근 차단 | 동일 |
| 소유자 로그인, 로컬 키 잠김 | 목록, 다운로드, 미리보기, 재생 가능 | 이름 대신 잠금 표시. API는 소유자에게 암호문만 반환할 수 있음 |
| 소유자 로그인, 로컬 키 열림 | 동일 | 브라우저에서 이름과 원본 복호화, 명시적 열기와 재생 가능 |
| 다른 계정 | 소유자 전용 자원은 404 | 동일 |

- 폴더명 암호화는 파일 보호와 별도로 새 폴더, 폴더 관리, 폴더 가져오기에서 선택한다. 키를 해제한 뒤 **새 폴더 → 남은 일반 폴더명 전환**에서 확인하면 휴지통을 제외한 저장소 전체에 적용된다. 중단 후 같은 메뉴에서 남은 항목을 전환한다. 기존 백업과 기록에 남은 과거 이름은 삭제되지 않는다. 키를 잃으면 보호된 폴더명을 복구할 수 없다.
- 업로드는 매번 파일별 암호화가 기본이다. 비암호화는 직접 선택한다. **일반 폴더명과 비암호화 파일 이름·내용은 서버가 읽을 수 있다.** 암호화한 파일도 크기, 소속, 접근 시각, 재생 사본 존재와 선택한 화질은 드러난다.
- 암호화 파일에는 썸네일을 만들지 않는다. 비암호화 이미지·동영상의 WebP 썸네일은 기기에서 만들고 소유자 전용 API로 제공한다. 파일 열기와 썸네일은 별개다.
- Spring Security의 [요청 권한 검사](https://docs.spring.io/spring-security/reference/servlet/authorization/authorize-http-requests.html)와 [CSRF 토큰](https://docs.spring.io/spring-security/reference/servlet/exploits/csrf.html)을 사용한다. `GET /api/session`으로 토큰을 받고 로그인 이후 갱신한다. 파일을 제공하는 API는 매 요청마다 로그인, 소유자, 현재 버전과 휴지통 상태를 검사한다. S3 URL은 브라우저에 노출하지 않는다. 로그인 세션의 비활성 만료는 30분이다.
- 키 잠금은 워커를 종료한다. 비암호화 항목까지 숨기려면 로그아웃한다. 서버 세션이 탈취되면 비암호화 데이터와 메타데이터가 노출될 수 있다. 브라우저에 전달되는 스크립트가 변조되면 키가 열린 동안 평문이 노출될 수 있다.
- 브라우저는 [파일별 마지막 검증 기록](ROLLBACK.md)을 IndexedDB에 보관한다. 로그아웃해도 식별자, 리비전과 인증한 이름 암호문의 해시는 남는다. 이전 상태가 감지되면 변경을 중지하고 새로 고친다. 경고가 계속되면 사이트 데이터를 지우기 전에 다른 기기나 백업과 대조한다. 처음 쓰는 기기나 기록을 지운 브라우저는 이전 상태와 비교할 수 없다.

## 구조

백엔드와 웹에서 같은 도메인 이름을 사용한다. 예를 들어 업로드 재개 동작을 수정할 때는 웹의 [resume.ts](web/src/transfer/resume.ts)와 서버의 [TransferQueries.java](backend/src/main/java/io/crypcloud/transfer/query/TransferQueries.java)를 함께 확인한다.

### 백엔드

| 경로 | 역할 |
|---|---|
| [access](backend/src/main/java/io/crypcloud/access) | 계정 역할과 사용자·관리자 권한 검사 애너테이션 |
| [domain](backend/src/main/java/io/crypcloud/domain) | 모듈이 공유하는 실패 사유와 검증 규칙 |
| [account](backend/src/main/java/io/crypcloud/account) | 계정 생성, 인증 정보, 관리 이력과 일별 사용량 |
| [security](backend/src/main/java/io/crypcloud/security) | Spring Security 필터, 요청 제한, 로그인·로그아웃과 CSRF |
| [vault](backend/src/main/java/io/crypcloud/vault) | 소유자별 저장소 생성과 잠금, 용량 예약·반환, 최초 키 검증값 등록, 암호화 모드 |
| [library](backend/src/main/java/io/crypcloud/library) | 폴더 트리, 파일 목록·이름·현재 버전, 즐겨찾기, 휴지통과 사용량 |
| [transfer](backend/src/main/java/io/crypcloud/transfer) | 원본·조각 전송, 무결성 확인, 썸네일과 재생 사본, 만료 데이터 정리 |
| [storage](backend/src/main/java/io/crypcloud/storage) | ObjectStore 포트, 로컬 디스크와 AWS SDK S3 구현 |
| [db/migration](backend/src/main/resources/db/migration) | Flyway 마이그레이션과 jOOQ 코드 생성의 기준 스키마 |

`transfer`는 `vault`, `library`, `storage`를 사용하고 `library`는 `vault`와 `account`를 사용한다. 각 모듈은 JPA 엔티티와 리포지토리를 패키지 내부에 둔다. 전송을 완료할 때 [UploadPublication](backend/src/main/java/io/crypcloud/transfer/command/UploadPublication.java)이 소유자별 잠금을 획득하고 `LibraryWrites.publish`가 같은 트랜잭션에서 수정 버전을 확인한 뒤 현재 파일을 교체한다. [ModulesTest](backend/src/test/java/io/crypcloud/ModulesTest.java)가 순환 의존성과 허용된 모듈 참조를 검사한다.

각 기능 안에서 컨트롤러는 요청과 응답을 처리하고 서비스는 권한·트랜잭션과 작업 순서를 관리한다. 상태 변경 규칙은 엔티티와 값 객체에 둔다. 도메인에서 발생한 `Failure`는 [FailureAdvice](backend/src/main/java/io/crypcloud/security/FailureAdvice.java)가 HTTP 오류로 변환한다. [LayersTest](backend/src/test/java/io/crypcloud/LayersTest.java)가 컨트롤러의 영속성 직접 접근, 서비스의 HTTP 의존, 리포지토리의 서비스 역참조와 쿼리 작성 방식을 검사한다.

엔티티 조회와 변경은 Spring Data JPA를 기본으로 한다. 복합 조회, 집계, 일괄 변경과 동시성 조건이 있는 쓰기는 리포지토리에서 jOOQ 생성 필드로 작성한다. 조회 결과는 필드나 타입이 지정된 생성자로 매핑한다. JPA 리포지토리의 JPQL은 애플리케이션 컨텍스트가 시작될 때 검증한다.

`backend`에서 `./gradlew clean check bootJar`를 실행하면 [GenerateSchema](backend/src/codegen/java/GenerateSchema.java)가 PostgreSQL 호환 모드의 임시 H2에 Flyway 마이그레이션을 적용하고 `build/generated/jooq`에 타입을 생성한다. 생성 결과는 커밋하지 않는다. 이 과정은 운영 DB에 연결하지 않는다. PostgreSQL의 잠금과 동시 쓰기 동작은 `scripts/integration.sh`에서 별도로 검증한다.

#### 조회와 변경의 분리 (CQRS)

`account`, `library`, `transfer`, `vault`는 PostgreSQL 하나를 공유한다. 조회는 같은 DB에서 커밋된 결과를 바로 읽는다. 검색용 변경 이력은 같은 트랜잭션에서 갱신한다.

| 패키지 | 책임 | 예시 |
|---|---|---|
| `command` | 변경 요청 검증, 잠금, 트랜잭션과 작업 순서 | [파일 이동](backend/src/main/java/io/crypcloud/library/command/file/MoveFiles.java), [원본 게시](backend/src/main/java/io/crypcloud/transfer/command/UploadPublication.java) |
| `query` | 읽기 전용 트랜잭션, jOOQ 조회와 DTO 매핑 | [파일 페이지](backend/src/main/java/io/crypcloud/library/query/file/LibraryQueries.java), [폴더 목록](backend/src/main/java/io/crypcloud/library/query/folder/FolderViews.java), [버전·진행률](backend/src/main/java/io/crypcloud/transfer/query/TransferQueries.java) |
| `projection` | 트랜잭션 단위 이벤트 병합과 검색 변경 기록 | [SearchProjection](backend/src/main/java/io/crypcloud/library/projection/SearchProjection.java) |
| `domain` | 엔티티 상태 전이와 공유 값 객체 | [파일](backend/src/main/java/io/crypcloud/library/domain/Entry.java), [원본](backend/src/main/java/io/crypcloud/transfer/domain/Original.java) |
| `persistence` | 변경을 위한 JPA 리포지토리, 조건부·일괄 쓰기 | [버전별 일괄 변경](backend/src/main/java/io/crypcloud/library/persistence/EntryBatch.java), [용량 예약](backend/src/main/java/io/crypcloud/vault/persistence/VaultUsage.java) |

[경계 검사](backend/src/test/java/io/crypcloud/CqrsTest.java)는 조회와 명령 간 상호 참조, 조회 코드의 엔티티 접근과 쓰기·잠금 호출, 트랜잭션과 HTTP 메서드 방향을 검사한다. 변경을 결정할 때 필요한 현재 상태는 명령 쪽에서 직접 확인한다. 파일 일괄 이동은 대상 폴더가 다른 항목을 한 번에 갱신한다. UPDATE 결과에 없는 항목만 추가로 조회해 같은 revision으로 이미 도착한 파일과 실패를 구분하고 실패한 ID만 입력 순서로 반환한다. 휴지통 일괄 변경은 한 건이라도 불일치하면 전체를 롤백한다.

저장소는 계정 생성 시 준비한다. 저장소가 없는 사용자의 목록 조회는 404를 반환한다. 로그인과 다운로드 사용량은 조회 트랜잭션과 분리해 기록한다. 같은 세션에서 UTC 날짜가 바뀌면 첫 성공 요청에 일별 활동을 다시 기록하며 다운로드한 바이트는 매번 합산한다.

#### 검색과 변경분 동기화

- [검색 조회 모델](backend/src/main/java/io/crypcloud/library/query/search/SearchIndex.java)은 `GET /api/search-index`에서 현재 사용자의 파일과 폴더를 반환한다. `directories=true`는 폴더만 읽는다. 이름과 검색어를 서버로 보내지 않고 브라우저에서 정렬·검색한다. 암호화된 이름은 키를 연 브라우저에서만 해독한다.
- 첫 조회는 객체 ID 순으로 1,000개씩 가져온다. 파일과 폴더의 ID가 같으면 둘을 같은 페이지에 넣는다. 다음 페이지는 `after=next`로 요청한다. [웹 클라이언트](web/src/library/indexSync.ts)는 첫 페이지의 `boundary`를 보관하고 다음 동기화에서 `since`로 전달한다. 여러 페이지를 읽는 동안 변경된 항목은 마지막에 한 차례 더 확인한다. 폴더 목록과 검색 결과는 독립적으로 관리한다.
- 기존 항목은 ID 기준으로 교체하고 `removedFiles`, `removedFolders`는 목록에서 지운다. 삭제와 휴지통 하위 항목의 숨김을 모두 반영한다. 동기화 도중 실패하면 마지막으로 확인한 검색 결과는 조회만 허용한다. 계정이나 저장소가 달라지면 이전 결과를 재사용하지 않는다.
- V12는 기존 객체 ID를 채운다. [V16](backend/src/main/resources/db/postgresql/V16__application_index_events.sql)은 V13의 변경 추적 트리거 4개와 함수 2개를 제거한다. 동기화 경계 뷰와 기존 변경·삭제 기록은 유지한다. Flyway 경로에는 `classpath:db/migration`과 `classpath:db/postgresql`을 모두 포함한다.
- **V16 배포 전 구버전 서버와 예약 작업의 쓰기를 모두 중지한다.** 구버전 서버와 직접 실행한 SQL은 변경을 자동 기록할 수 없다. 운영 데이터 보정 시 같은 트랜잭션에서 해당 ID의 변경 기록도 갱신해야 한다. 구버전으로 돌아갈 때는 쓰기를 재개하기 전에 V13의 트리거와 함수를 복구하고 Flyway 이력과 앱 버전을 맞춘다.
- 트랜잭션 번호 순서와 커밋 순서는 다를 수 있다. 가장 오래된 진행 중 트랜잭션부터 다시 조회하므로 장기 트랜잭션이 있으면 이미 받은 항목도 재전송될 수 있다. 변경 테이블에는 객체별 최근 상태 한 건을 유지하며 삭제 ID도 남는다. 오래된 클라이언트가 삭제를 놓칠 수 있으므로 삭제 이력을 임의로 지우지 않는다.

#### 명령과 이벤트 처리

파일·폴더 편집과 휴지통 명령은 [CommandPipeline](backend/src/main/java/io/crypcloud/library/command/CommandPipeline.java)에 명령 객체와 핸들러를 전달한다. 파이프라인이 사용자 권한과 트랜잭션을 관리하고 `vault` 또는 `entry`로 잠금 범위를 선택한다. 핸들러는 소유권과 revision 등 기능별 조건을 확인한 뒤 결과와 [LibraryEvent](backend/src/main/java/io/crypcloud/library/LibraryEvent.java)를 함께 반환한다. 일괄 이동은 UPDATE가 실제로 반환한 ID만 전달한다.

업로드 게시, 버전 복원, 재생본·썸네일 변경, 영구 삭제는 기존 트랜잭션 안에서 `LibraryEvents.collect`를 호출한다. 원본을 게시하기 전의 임시 파일과 중복 업로드 재시도는 변경 대상으로 등록하지 않는다. 객체 스토리지 호출은 DB 트랜잭션 밖에서 실행한다.

[수집기](backend/src/main/java/io/crypcloud/library/projection/TransactionEvents.java)는 쓰기 트랜잭션마다 한 번 등록된다. 커밋 직전에 각 `LibraryProjection`에 전체 이벤트 목록을 한 번 전달한다. 검색용으로 소유자·객체 ID·파일/폴더 구분별 마지막 상태를 남기고 [IndexWriter](backend/src/main/java/io/crypcloud/library/persistence/IndexWriter.java)가 JPA 변경을 반영한 뒤 500건 단위로 UPSERT한다. 실패하면 원본 변경도 함께 롤백한다. 외부 통신이나 새 이벤트 발행은 이 단계에서 수행하지 않는다.

#### 변경과 잠금

즐겨찾기는 해당 파일만 잠그고 revision을 확인한다. 폴더 이동은 재귀 조회로 상위 경로와 순환 여부를 검증한다. 트리 변경과 용량 정산은 저장소 잠금을 유지한다. PostgreSQL에서 파일 이동과 휴지통 일괄 변경은 ID와 revision을 같은 순서의 배열 두 개로 바인딩한다. `unnest`로 같은 위치의 값끼리 쌍을 만들어 한 번의 UPDATE에서 검증한다. 배치 크기가 달라져도 SQL 형태가 일정하다.

일반 목록은 최대 200건을 먼저 고른 뒤 PostgreSQL의 LATERAL 조인으로 해당 원본만 조회한다. [V14](backend/src/main/resources/db/postgresql/V14__listing_indexes.sql)는 해상도가 있는 재생본에 부분 인덱스를 추가한다. 파일 이동 시 중복 갱신을 줄이기 위해 기존 `entry_listing`의 선두 세 열과 같은 `entry_children`을 제거한다.

[V15](backend/src/main/resources/db/postgresql/V15__entry_move_indexes.sql)는 파일 목록 인덱스의 첫 열을 폴더 ID로 바꿔 폴더 삭제 시 외래 키 검증에도 사용한다. 휴지통 보존 기간 조회 인덱스에는 삭제 시각이 있는 행만 넣는다. 마이그레이션 중 `original`과 `entry` 쓰기가 대기할 수 있어 운영 배포 시 작업 시간을 확보한다.

영구 삭제는 저장소 잠금 안에서 대상과 원본을 일괄 검증하고 만료시킨다. 커밋 후 객체를 500개 단위로 지운다. 삭제를 확인한 묶음만 원본과 사용량을 함께 정산한다. 실패한 묶음의 메타데이터와 사용량은 다음 정리에서 재시도할 수 있도록 남긴다.

#### 성능 측정

Java 21, Python 3, Docker가 있는 환경에서 저장소 루트의 [벤치마크](scripts/benchmark-cqrs.py)를 실행한다. 비교할 JAR을 인자 순서대로 실행하며 각 JAR에 새 PostgreSQL 17 컨테이너를 사용한다.

```sh
python3 -B scripts/benchmark-cqrs.py --verify-index /path/to/before.jar backend/build/libs/crypcloud.jar
```

폴더 3,000개와 파일 10,000개를 준비한다. 폴더 목록과 파일 첫 페이지 200개를 읽는 요청, 파일 500개를 루트와 하위 폴더 사이에서 이동하는 요청을 각각 10회 예열하고 30회 측정한다. 출력은 단일 세션의 HTTP 응답 시간 중앙값·p95와 `pg_stat_statements`의 요청당 SELECT·파일 UPDATE 횟수다. 두 버전을 비교할 때는 같은 호스트에서 다른 빌드와 테스트가 끝난 뒤 실행한다.

`--latency`를 지정하면 전체 목록 첫 페이지, 폴더 트리를 제외한 루트 파일 첫 페이지, 파일 500개 이동을 각각 30회 예열하고 100회 측정한다. HTTP 응답 시간과 함께 각 SQL의 평균·최대 실행 시간과 호출당 WAL 바이트를 출력한다. SQL 실행 시간은 개별 요청의 p95와 직접 대응하지 않는다. 실행 순서의 영향을 줄이려면 아래 예처럼 두 버전을 역순으로 한 번 더 측정한다.

```sh
python3 -B scripts/benchmark-cqrs.py --latency before.jar after.jar after.jar before.jar
```

추가로 8개 클라이언트가 같은 revision으로 경합할 때 1건만 성공하는지 확인하고 서로 다른 파일을 각 20회 변경한다. `--verify-index`는 검색 초기 동기화와 로컬 객체 500개 영구 삭제를 한 번씩 측정한다. 새 버전에서는 변경·삭제 반영, 트랜잭션 커밋 순서가 뒤바뀐 경우, 서로 다른 revision이 섞인 이동과 휴지통 일괄 변경의 롤백도 검증한다. SQL 횟수는 PostgreSQL이 실행한 최상위 SELECT, INSERT, UPDATE, DELETE를 합산한다. CI는 V16에서 요청당 파일 500개 이동의 검색 UPSERT가 1회, 처리 행이 500건인지 확인한다. 트리거 내부 작업, 객체 스토리지 호출, 네트워크 왕복 횟수와는 다르다.

### 웹

| 경로 | 역할 |
|---|---|
| [library](web/src/library) | 파일 탐색 화면과 상태, 폴더 경로, 목록·미리보기, 업로드 대화상자 |
| [vault](web/src/vault) | 키 관리 화면, 키 파일 생성·잠금 해제, 암호화 워커 |
| [transfer](web/src/transfer) | 업로드, 이어 올리기, 조각 전송, 다운로드와 원본 복원 |
| [media](web/src/media) | 썸네일 생성, MP4 분할, 기기 내 변환, HLS·DASH 재생 |
| [api](web/src/api) | HTTP·CSRF 처리, 런타임 스키마, [OpenAPI](web/openapi.json) 기반 [Orval 클라이언트](web/src/api/generated/client.ts) |
| [shared](web/src/shared) | 브라우저에서 파일 저장과 SHA-256 계산에 쓰는 공통 함수 |

파일 탐색 기능은 [library/features](web/src/library/features) 아래에서 기능별로 관리한다. [경계 검사](web/scripts/check-boundaries.mts)는 기능 모듈에서 `useWorkspace`를 직접 가져오거나 다른 기능의 내부 파일을 참조하면 `npm run lint`를 실패시킨다. 모듈 간에 공개할 계약은 디렉터리의 `index.ts`로 제공한다.

화면별 입력은 [viewProps.ts](web/src/library/viewProps.ts)에서 선택한다. 기능별로는 [featureProps.ts](web/src/library/featureProps.ts)의 `fileAction`, `headerAction`, `panelBody`에 필요한 필드만 선언한다. 예를 들어 [즐겨찾기 버튼](web/src/library/features/favorite/actions.tsx)은 대상 파일과 `busy`, `run`만 받는다. 이 제한은 타입 검사와 실행 시 모두 적용된다.

| 기능 안에 추가할 파일 | 자동으로 연결되는 위치 |
|---|---|
| [section.ts](web/src/library/features/favorite/section.ts) | 사이드바 항목, 파일 필터 조건, 목록 배지. 메뉴 ID는 고유해야 한다. |
| [actions.tsx](web/src/library/features/download/actions.tsx) | [ActionSlot](web/src/library/ActionSlot.tsx) 이름과 일치하는 컴포넌트를 내보내면 해당 위치에 표시된다. |
| [panel.ts](web/src/library/features/move/panel.ts) | `feature:`로 시작하는 고유 ID와 제목, 본문 컴포넌트를 등록한다. 버튼에서 `state.show(id)`로 연다. |
| [listing.tsx](web/src/library/features/search/listing.tsx) | 기본 폴더 탐색에 검색창과 필터·정렬을 추가한다. |

목록을 구성하는 `listing.tsx`와 드롭한 파일을 받는 `acceptsFiles` 패널은 각각 최대 하나만 등록한다. 등록된 목록 기능이 없으면 [기본 폴더 탐색](web/src/library/useListing.ts)을 사용한다. 업로드 대기 목록은 [업로드 패널](web/src/library/features/upload/UploadPanel.tsx)이 소유한다. 키를 요청하면 해당 패널의 입력 상태를 유지하고 잠금 해제 후 복귀한다. 패널을 닫으면 대기 목록을 해제한다.

`web`에서 `node scripts/check-optional.mts`를 실행하면 임시 복사본에서 모든 기능 모듈을 제외하고 타입 검사와 프로덕션 빌드를 수행한다. Chrome에서 모의 API로 폴더 진입과 루트 복귀를 확인한다. CI에서도 이 검사를 실행한다.

검색 조건은 [search.ts](web/src/library/features/search/search.ts)의 `criteria`에 입력 형식과 판별 함수를 함께 정의한다. 초기값과 화면 입력 필드는 이 정의에서 생성한다. 파일 변경 작업에는 기존 `state.run`을 사용하고 여러 파일을 변경할 때는 대상 목록을 넘겨 리비전을 검증한다.

웹 단위 테스트는 대상 코드 옆에 `*.test.ts`로 두고, 브라우저 통합 테스트는 [e2e](web/e2e)에 둔다. [Oxlint](web/.oxlintrc.json)는 전송이나 미디어 처리 코드가 파일 탐색 화면을 직접 가져오는 등의 역방향 참조를 검사한다.

API 계약을 변경하면 로컬 서버를 `API_DOCS=true`로 실행하고 `web/`에서 `npm run api`를 실행한다. 이 명령은 루트 `.env`의 `ADMIN_PASSWORD`를 사용한다. Vite 프록시와 API 생성 명령은 기본적으로 `http://127.0.0.1:<PORT>`에 연결하며 `API_ORIGIN`으로 주소를 지정할 수 있다.

### 파일 목록과 전송

- `GET /api/library?trash=false`는 루트 파일을, `folder`를 함께 지정하면 해당 폴더의 파일을 조회한다. `trash=true`는 휴지통을 조회한다. 응답은 최대 200개다. 다음 페이지는 마지막 항목의 `modified`와 `id`를 각각 `before`와 `after`로 넘긴다. 웹의 폴더 트리는 `GET /api/search-index?directories=true`로 동기화한다. 전체 폴더 조회용 `GET /api/directories`도 지원한다.
- 웹은 스크롤할 때 다음 페이지를 읽는다. 검색, 파일 필터, 즐겨찾기와 다중 선택은 해당 범위의 남은 페이지도 읽는다.
- 파일명·크기·수정일을 오름차순이나 내림차순으로 정렬한다. 기본 수정일 내림차순 외에는 모든 페이지를 읽어 정렬한다. 동률은 ID 오름차순이며 파일명 정렬에서는 잠긴 이름을 양방향 모두 맨 뒤에 ID순으로 둔다. 이름 인증에 실패하면 해당 목록 대신 경고를 표시한다. 복호화한 이름은 브라우저 메모리에서만 처리한다.
- ‘선택’ → ‘파일 이동’에서 루트(내 저장소)나 하위 폴더를 고른다. 500개씩 처리하며 변경된 파일이나 삭제된 대상 등으로 이동하지 못한 항목은 결과에 표시하고 선택을 유지한다. 연결이 끊기면 이동 여부를 목록에서 확인한다.
- 검색 범위를 ‘현재 폴더’에서 ‘전체 저장소’로 바꾸면 휴지통을 제외한 모든 폴더와 파일을 검색한다. 결과 아래의 상위 경로를 누르면 해당 폴더로 이동한다. 보호된 폴더명과 암호화된 파일명은 키를 연 브라우저에서만 검색할 수 있으며 키를 잠그면 검색어와 복호화한 이름을 지운다.
- ‘파일 필터’에서 유형, 크기(바이트), 수정일, 보호 방식을 조합할 수 있다. 크기와 수정일은 양쪽 경계를 포함하고 날짜는 브라우저의 현지 시간 기준이다. ‘필터 초기화’는 검색어와 검색 범위를 유지한다.
- 동시 업로드는 최대 3개 파일이다. 휴지통 일괄 변경은 500개 단위로 확정되며 이후 묶음이 실패해도 앞서 완료한 묶음은 유지된다.
- V5부터 V7까지의 마이그레이션은 기존 사용량 집계, 목록·만료 인덱스 생성과 임시 객체 추적을 수행한다. 구버전 서버는 사용량 카운터를 갱신하지 않으므로 업그레이드 시 기존 서버의 쓰기를 먼저 중단한다. 저장 후 확정되지 않은 임시 객체는 1시간 후 정리 대상이 된다.

## 저장과 복원

- 휴지통 비우기는 검색·필터로 숨겨진 항목까지 포함해 동기화한 파일과 최상위 폴더의 ID·revision을 전송한다. 새로 추가된 항목은 다음 작업에 포함되며 복원 또는 변경된 대상이 있으면 요청 전체가 거절된다. 영구 삭제는 하위 항목과 이전 버전까지 복구할 수 없게 한다. 객체 삭제에 실패하면 정리 기록을 유지하고 예약 작업에서 재시도한다. 각 버전의 객체가 모두 정리된 뒤 해당 용량을 반환한다.
- 영구 삭제 요청 하나에서 확인한 항목을 모두 검증한 뒤 한 트랜잭션으로 휴지통에서 제거한다. 폴더 하위 파일은 루트별 서브쿼리로 찾는다. 요청과 하위 항목은 메모리에 올라가며, 객체 삭제도 응답 전에 시도하므로 대량 삭제는 프록시의 요청 크기나 응답 시간 제한에 걸릴 수 있다. 응답을 받지 못한 경우 목록과 사용량을 새로 확인한다. 성공 응답 후에도 정리 재시도 중인 용량은 사용량에 남는다.
- 기본 저장소는 Compose의 objects 볼륨이다. 자체 실행 시 `DATA_DIR`에 절대 경로를 지정한다. S3는 `STORAGE=s3`, `S3_BUCKET`, `AWS_REGION`과 AWS SDK 자격 증명이 필요하다. 호환 서버에는 `S3_ENDPOINT`도 지정한다. 비공개 버킷과 조건부 쓰기를 지원하는 엔드포인트를 사용한다. 어댑터 전환 시 기존 데이터는 자동 이동하지 않는다.
- 목록·검색·정렬·다운로드는 모두 파일의 현재 표시 이름을 사용한다. 이름 변경은 원본과 재생 사본을 그대로 둔다. 원본 교체 시 보호 방식이 같으면 현재 이름을 유지한다. 보호 방식이 바뀌면 새 원본의 업로드 이름을 사용하며 기존 이름을 다른 보호 방식으로 변환하지 않는다.
- 소유자는 파일 정보의 ‘이전 버전’에서 교체 후 24시간 이내에 원본을 복원할 수 있다. 위치와 즐겨찾기는 그대로 두고, 보호 방식이 같으면 현재 이름을 유지한다. 일반과 암호화 사이를 전환할 때는 선택한 버전의 업로드 이름을 사용한다. 교체되는 원본도 24시간 보관한다. 해당 원본의 일반 파일 썸네일만 다시 표시하며 재생용 사본은 복원하지 않는다.
- `VAULT_BYTES` 기본값은 100 GiB다. 원본과 재생 조각, 썸네일, 진행 중인 예약과 보존 중인 버전을 포함한다. DB 메타데이터와 인프라 백업은 별도다. 교체한 버전은 24시간, 휴지통은 30일 후 정리 대상이 된다. 만료 작업은 15분마다 실행한다. DB와 객체 파일을 일관된 시점으로 함께 백업한다.
- 4 MiB보다 큰 파일은 같은 브라우저에서 같은 경로, 보호 방식과 원본을 재선택하면 전송을 재개한다. Web Locks와 로컬 저장소가 필요하다. 신규 전송은 조각별 지문을 누적하며 재개할 때 전송을 시도한 범위를 다시 검증한다. 재개 기록과 잠금은 불변 계정 ID와 저장소 ID로 구분한다. 로그아웃·세션 만료·계정 전환 시 떠나는 계정의 재개 기록을 제거한다. 소유자를 확인할 수 없는 이전 형식의 기록은 앱 로드 시 제거하므로 미완료 전송은 새로 시작한다. 이미 저장한 파일과 키에는 영향이 없다. 브라우저에는 재개용 지문, 임의 ID, 구간별 salt와 시각을 보관한다. 미완료 작업은 마지막 조각 전송 후 24시간이 지나면 만료된다. 취소는 해당 세션을 종료한다.
- 조각은 SHA-256으로 확인한다. 암호화 모드는 HKDF-SHA-256으로 용도별 키를 파생하고 AES-256-GCM으로 인증한다. 재개 시 이전 범위는 유지하고 새 범위는 새 salt를 사용한다. 키 파일의 비밀번호 보호를 선택하면 PBKDF2-SHA-256과 AES-GCM으로 루트 키를 감싼다. 서버에는 키 확인용 암호문만 등록한다.
- 영상 업로드에서 MP4 재생용 사본을 켜면 호환성, 영상 길이와 예상 추가 용량을 확인할 수 있다. 화질을 선택하지 않으면 호환 MP4의 H.264/AAC 트랙은 MP4Box로 재인코딩 없이 조각화한다. 그 외 MP4·MOV·WebM·MKV는 [기기 내 변환](DESIGN.md)에 필요한 WebCodecs 지원을 확인한다. 진행 표시 옆 ×로 취소할 수 있다. hls.js가 인증 API에서 사본을 읽는다. 사본은 원본의 보호 방식을 따른다. 변환 실패 시 이미 확정된 원본은 유지한다. 텍스트와 JSON은 첫 조각을 검증해 앞 100,000바이트를 표시한다. 사본 없는 이미지와 영상의 메모리 미리보기와 스트리밍 저장 미지원 브라우저의 다운로드는 128 MiB로 제한한다.
- 원본 높이 이하의 360p·720p·1080p 중 원하는 화질을 선택하면 기기에서 하나씩 변환한다. 화질마다 예상 추가 용량을 표시하며 일부 변환이 실패해도 완료한 사본은 재생할 수 있다. 재생 중 화질을 바꾸면 현재 위치와 일시정지 상태를 유지한다. 파일 정보의 **더보기**에서 화질별 저장 용량을 보고 사본을 개별 삭제할 수 있다.
- 재생용 사본이 있으면 **재생**으로 HLS를, **MPEG-DASH**로 [DASH](DASH.md)를 선택한다. 기기나 코덱 문제로 재생할 수 없을 때는 오류 화면의 **원본 다운로드** 또는 **파일 정보 → 다운로드**를 이용한다. 권한·무결성·원본 변경 오류가 나면 재생을 멈추고 안내에 따라 세션과 파일 상태를 확인한다. 저장 위치를 선택할 수 없는 브라우저에서 128 MiB를 초과하는 원본은 조각별 저장이 가능한 데스크톱 브라우저에서 다운로드한다. [버전별 측정 결과와 실기기 확인 절차](MEDIA.md)

## 개발과 검증

로컬 PostgreSQL에 전용 DB를 준비하고 루트 `.env`의 `DATABASE_URL`(JDBC), `DB_USER`, `DB_PASSWORD`를 실제 DB와 맞춘다. 기존 파일이 있으면 `DATA_DIR`에 기존 저장 경로를 지정한다. 기본값은 프로젝트 루트의 `./data`다. Compose는 컨테이너 전용 DB 주소와 데이터 볼륨을 사용한다.

`./gradlew bootRun`과 아래 JAR 실행 명령은 루트 `.env`를 자동으로 읽는다. JAR은 실행 디렉터리를 기준으로 파일을 찾는다. 셸 환경 변수가 우선한다. Spring은 이 파일을 Java properties 형식으로 읽으므로 값에 따옴표를 두르지 않고 주석은 별도 줄에 쓴다. 비밀번호에는 영문과 숫자로 구성한 난수를 권장한다.

```sh
(cd web && npm ci && npm run check && npm run build)
(cd backend && ./gradlew clean check bootJar)
java -jar backend/build/libs/crypcloud.jar
```

개발 서버를 분리하려면 각 디렉터리에서 `./gradlew bootRun`과 `npm run dev`를 실행한다. API는 Vite 프록시를 거친다. 웹을 수정하면 JAR 생성 전에 웹부터 다시 빌드한다.

- 백엔드 테스트는 H2의 PostgreSQL 호환 모드로 실행한다. MockMvc와 테스트 사용자로 익명·타인 접근, 버전 교체, 폴더 순환, 휴지통과 동시 생성을 확인한다.
- Chrome 통합 테스트는 **매번 폐기할 새 DB와 새 저장 디렉터리**가 필요하다. 테스트가 만든 키는 보관하지 않는다. 로컬 테스트 서버를 시작하고 `web/`에서 관리 비밀번호 환경 변수를 설정한 뒤 `E2E_ORIGIN=http://127.0.0.1:8080 npm run e2e`를 실행한다.
- Docker 환경은 `docker compose config --quiet`로 검증한다. Compose 실행에 필요한 비밀번호가 설정되어야 한다.

## 품질 기준과 CI

[GitHub Actions](.github/workflows/ci.yml)는 push, pull request, 수동 실행에서 두 작업을 수행한다. 저장소에서 병합을 차단하려면 브랜치 규칙의 필수 상태 검사에 `quality`와 `infrastructure`를 지정한다.

- `quality`는 Node.js 22와 Java 21로 위의 검사 및 빌드를 실행한다. 완성된 JAR을 PostgreSQL 17에 연결하고 API 명세와 생성 클라이언트의 차이를 검사한다. Chrome으로 키 생성, 암호화 파일 전송 재개, 썸네일 접근 제어, 로그아웃, 원본 복호화, 영상 재생과 탐색을 검증한다. 중복 가입과 한도 변경·업로드 예약의 동시 요청도 PostgreSQL에서 검증한다. 고정된 V7 커밋으로 웹과 JAR을 빌드해 별도 스키마에서 업그레이드 검증을 반복한다. npm 감사에서 high 이상이 발견되면 실패한다. 테스트와 분석 보고서는 7일간 보관한다.
- `infrastructure`는 actionlint와 ShellCheck로 워크플로와 셸 스크립트를 검사하고 Compose 구성 검증과 Docker 이미지 빌드를 수행한다.

| 대상 | 도구와 실패 기준 |
|---|---|
| Java | javac 경고를 오류로 처리한다. Spotless, Checkstyle, PMD, SpotBugs를 실행한다. 파일 300줄, 메서드 65줄, 매개변수 7개, 순환 복잡도 10이 상한이다. |
| 백엔드 테스트 | JaCoCo 전체 줄 88%, 분기 70%, 메서드 80% 이상을 요구한다. |
| 웹 | Prettier, TypeScript strict, 타입 기반 Oxlint와 Stylelint를 실행한다. 린트 경고는 허용하지 않는다. 빈 줄과 주석을 제외하고 파일 300줄, 함수 80줄, 중첩 깊이 3, 순환 복잡도 10가 상한이다. |
| 웹 단위 테스트 | Vitest로 `library`, `folders`, `resume`, `parts`, `schemas`, `http` 각 파일의 줄·구문·함수 90%, 분기 80% 이상을 요구한다. 화면과 워커를 포함한 전체 앱의 수치와는 구분한다. |

수동으로 포맷을 고칠 때는 `web`에서 `npm run format`, `backend`에서 `./gradlew spotlessApply`를 실행한다. 로컬 보고서는 `web/coverage/`와 `backend/build/reports/`에 생성된다. 생성된 API 코드는 포맷과 린트 대상에서 제외하고 타입 검사와 재생성 비교로 검증한다. SpotBugs에서 ORM이 직접 매핑하는 필드의 미사용 경고는 [명시한 필드](backend/config/spotbugs.xml)에 한해 제외한다. 사용자 영상의 자막과 파일 드롭 영역에는 [접근성 규칙 예외](web/.oxlintrc.json)를 한정해 둔다.

### CI 통합 테스트 재실행

일반 실행은 빈 스키마에서 시작한다. 업그레이드 검증은 웹 자산을 포함한 V7 또는 V8 JAR을 준비한 뒤 같은 명령에 `LEGACY_JAR=/absolute/path/to/v7.jar`를 추가한다. 이전 앱에서 Chrome으로 키 파일과 원본, 재생 사본을 만든 뒤 같은 스키마와 객체 디렉터리로 새 앱을 시작한다. 전체 목록과 용량이 동일한지 비교하고 기존 키로 복호화하고 표시 이름 변경과 다운로드를 확인한다. 두 모드 모두 가입·암호화 업로드·타인 접근 차단·정지·재활성화·통계를 검증한다. 테스트용 키는 종료 시 삭제한다.

위의 웹과 JAR 빌드 후 로컬 전용 PostgreSQL DB에 스키마 생성 권한이 있는 계정으로 실행한다. Node.js 22.19 이상, Chrome, FFmpeg(libx264), OpenSSL, curl이 필요하다. DB 이름과 사용자 기본값은 `crypcloud`이고 포트는 5432다. DB 비밀번호는 환경 변수로 설정한다.

```sh
TEST_DB_NAME=crypcloud TEST_DB_PORT=5432 DB_USER=crypcloud scripts/integration.sh
```

스크립트는 127.0.0.1의 18084 포트를 사용한다. 실행마다 임의의 관리자 비밀번호와 새 스키마, 임시 저장 디렉터리를 만든다. 종료 시 서버를 중지하고 임시 파일을 지운다. 로컬 DB에는 `test_`로 시작하는 스키마가 남으므로 폐기 가능한 DB를 사용한다. API 재생성 결과가 Git 인덱스와 다르면 작업 트리에 차이를 남기고 실패한다.

## 현재 범위와 후속 작업

현재는 관리자 한 명, 여러 회원과 단일 애플리케이션 프로세스 기준이다. 용량과 트리 변경은 저장소별로 직렬화하고 API로 바이트를 중계한다. 조각 저장이 느리면 해당 사용자의 다른 변경도 기다릴 수 있다. 대규모 목록 페이지 처리, 여러 서버 간 세션 공유, 작업 아웃박스, 프로세스 강제 종료 뒤 고아 객체 대조, 과거 버전 복원 UI는 후속 작업이다. 실제 iOS·Android와 대용량 파일, 실제 AWS 환경의 한계는 별도 검증이 필요하다.

[설계서](DESIGN.md) · [도메인 규칙](DOMAIN.md) · [시안과 UI 규칙](UI_CONCEPTS.md)
