# CrypCloud

파일별로 암호화를 선택할 수 있는 개인용 파일 저장소다. 암호화 영상은 브라우저에서, 비암호화 영상은 서버에서 재생 사본을 만든다. React 앱과 Spring Boot API를 같은 출처에서 제공한다.

[기술 문서 목록](docs/README.md) · [시스템 구성도](docs/architecture.md) · [암호화 범위](docs/encryption.md) · [API 계약](docs/api.md)

## 시작하기

Java 21과 PostgreSQL 17을 기준으로 구성했다. Compose로 실행하면 호스트에 Java와 Node를 설치할 필요가 없다.

1. 루트에 `.env`가 없으면 `cp .env.example .env`로 만들고 `ADMIN_PASSWORD`, `DB_PASSWORD`에 서로 다른 값을 지정한다. 관리 비밀번호는 12자 이상, UTF-8 기준 72바이트 이하다.
2. 프로젝트 루트에서 `docker compose up --build`를 실행한다.
3. [로컬 앱](http://localhost:8080)에 `admin`과 설정한 비밀번호로 로그인한다. 첫 실행에서만 이 값으로 admin 계정을 만든다.
4. **키 관리**에서 키 파일을 저장하고 다시 열어 확인한다. 키 파일 비밀번호를 지정했다면 키를 열 때 그 비밀번호도 필요하다. 키를 별도 장소에 백업한다. 로그인 비밀번호로 키를 복구할 수 없다.

Compose는 호스트의 루프백에만 포트를 연다. 예시의 `COOKIE_SECURE=false`는 로컬 HTTP 개발용이다. 외부 배포 시 HTTPS와 `COOKIE_SECURE=true`를 사용하고 프록시에서 최대 32 MiB의 조각 요청을 허용한다. DB와 객체 저장소는 웹에 공개하지 않는다. 운영 전 로그인 시도 제한, 백업·복원, 부하와 키 관리 절차를 검증한다.

## 사용 전 확인

- 서버 오류의 요청 번호를 검색하거나 Grafana를 실행하려면 [로깅과 오류 추적](docs/logging.md)을 확인한다. 웹 오류 전송은 기본적으로 꺼져 있다.
- 재생용 사본은 선택 사항이다. Docker 실행 이미지에는 FFmpeg가 포함된다. JAR을 직접 실행할 때 비암호화 영상의 사본을 만들려면 서버에서 `ffprobe`와 `ffmpeg`(libx264, AAC)를 실행할 수 있어야 한다. [영상 처리 및 임시 디스크 사용량](docs/media.md)을 확인한다.
- 업로드 기본값은 암호화다. 일반 파일과 일반 폴더 이름은 서버가 읽을 수 있다. 새 암호화 원본은 MIME과 실제 크기, 파일명 길이를 숨긴다. 서버에는 크기 구간과 폴더 관계, 재생 사본 유무가 보인다. [기존 형식과 저장 비용](docs/encryption.md)을 확인한다.
- 키 잠금 후에도 일반 파일에 접근할 수 있다. 공용 기기에서는 로그아웃한다. 키를 잃으면 서버에서 원본을 복구할 수 없다.
- 공개 가입은 기본적으로 꺼져 있다. [계정과 저장소 운영](docs/domain.md)에서 가입 설정, 관리자 계정 복구, 버전 보존 정책을 확인한다.
- [DB 이전 절차](docs/database.md)를 확인하고 DB와 객체 저장소를 같은 시점으로 백업한다.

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

## 검증 경로

[CI](.github/workflows/ci.yml)는 웹과 서버 빌드, API 재생성, 브라우저 통합 및 이전 버전 호환성, 인프라 설정을 검사한다. [서버 검증](docs/backend.md), [웹 검증](docs/frontend.md), [미디어 검증](docs/media.md)에 개별 실행 방법을 정리했다.

### CI 통합 테스트 재실행

일반 실행은 빈 스키마에서 시작한다. 업그레이드 검증은 웹 자산을 포함한 V7 또는 V8 JAR을 준비한 뒤 같은 명령에 `LEGACY_JAR=/absolute/path/to/v7.jar`를 추가한다. 이전 앱에서 Chrome으로 키 파일과 원본, 재생 사본을 만든 뒤 같은 스키마와 객체 디렉터리로 새 앱을 시작한다. 전체 목록과 용량이 동일한지 비교하고 기존 키로 복호화하고 표시 이름 변경과 다운로드를 확인한다. 두 모드 모두 가입·암호화 업로드·타인 접근 차단·정지·재활성화·통계를 검증한다. 테스트용 키는 종료 시 삭제한다.

위의 웹과 JAR 빌드 후 로컬 전용 PostgreSQL DB에 스키마 생성 권한이 있는 계정으로 실행한다. Node.js 22.19 이상, Chrome, FFmpeg(libx264), OpenSSL, curl이 필요하다. DB 이름과 사용자 기본값은 `crypcloud`이고 포트는 5432다. DB 비밀번호는 환경 변수로 설정한다.

```sh
TEST_DB_NAME=crypcloud TEST_DB_PORT=5432 DB_USER=crypcloud scripts/integration.sh
```

스크립트는 127.0.0.1의 18084 포트를 사용한다. 실행마다 임의의 관리자 비밀번호와 새 스키마, 임시 저장 디렉터리를 만든다. 종료 시 서버를 중지하고 임시 파일을 지운다. 로컬 DB에는 `test_`로 시작하는 스키마가 남으므로 폐기 가능한 DB를 사용한다. API 재생성 결과가 Git 인덱스와 다르면 작업 트리에 차이를 남기고 실패한다.
