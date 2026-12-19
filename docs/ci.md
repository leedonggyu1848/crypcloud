# CI 실행과 실패 진단

[GitHub Actions 워크플로](../.github/workflows/ci.yml)는 PR을 열거나 갱신할 때, main에 푸시할 때, 수동으로 실행할 때 동작한다. PR이 없는 작업 브랜치의 푸시에는 자동 실행하지 않는다. 같은 PR을 갱신하면 진행 중이던 이전 실행을 취소한다.

## 검증 순서

| 작업 | 검증 범위 | 시작 조건 |
|---|---|---|
| `build` | 웹 타입 검사와 번들 생성, 웹 자산을 포함한 서버 JAR 패키징 | 없음 |
| `quality` | 서버 정적 분석·테스트·커버리지, FFmpeg 서버 인코딩 검사 | 없음 |
| `web` | 포맷·린트·단위 테스트·커버리지, Chrome 검색 인덱스·선택 기능 제외 검사, npm 감사 | 없음 |
| `infrastructure` | actionlint, ShellCheck, Gradle 재시도 정책 테스트, 기본·모니터링 Compose 설정, Dockerfile 정적 검사 | 없음 |
| `integration` | 빈 PostgreSQL에서 API 계약 재생성과 Chrome 통합 테스트 | 환경 준비는 즉시 시작하고 서버 실행은 `build` 성공 후 시작 |
| `postgres` | PostgreSQL 인덱스 일괄 처리, 롤백, 커밋 순서 | `build` 성공 |
| `image` | 실행 이미지 빌드, JAR 일치 여부, 비루트 사용자, 데이터·로그 디렉터리 쓰기 권한, PostgreSQL 연결과 세션 API 응답, FFmpeg·ffprobe 영상 변환 확인 | Buildx 준비는 즉시 시작하고 이미지 빌드는 `build` 성공 후 시작 |

`build`는 `npm run build`에서 `tsc -b`를 한 번 실행한다. 완성된 JAR은 `application` 아티팩트로 7일간 보관한다. `integration`, `postgres`, `image`가 같은 실행의 JAR을 사용한다. 전체 CI의 성공 여부는 모든 작업 결과로 판단한다.

`integration`과 `image`는 러너를 미리 준비한 뒤 `actions: read` 권한으로 현재 실행의 `build` 결과를 확인한다. `build`가 실패하면 두 작업도 중단한다. 워크플로 전체 3분 이내가 목표이며, 병렬 러너가 부족하거나 의존성 다운로드를 재시도하면 더 걸릴 수 있다.

## Chrome 통합 테스트

GitHub Actions에서는 검사할 기능이 작업 이름에 표시된다. 일반 기능 4개 작업과 영상 파일이 필요한 8개 작업은 각각 별도 러너에서 PostgreSQL과 서버를 띄우고 Playwright 워커 2개로 실행한다. `media` 작업만 FFmpeg로 테스트 영상을 생성한다. API 계약은 `accounts`를 포함한 작업에서 한 번 재생성하고 변경 여부를 확인한다.

[워크플로](../.github/workflows/ci.yml)의 `integration` 작업에서 `name`은 표시할 이름, `suite`는 실행 환경, `specs`는 담당할 테스트 파일을 지정한다. 예를 들어 ‘영상 · 디코딩 오류와 원본 복귀’는 `decode.spec.ts`와 `diagnostics.spec.ts`를 실행한다. 다른 파일에 테스트가 추가돼도 이 배정은 바뀌지 않는다.

로컬 전체 실행에서는 모든 테스트가 한 서버의 루프백 주소에서 가입한다. [통합 테스트 스크립트](../scripts/integration.sh)는 이때만 IP당 시도 한도를 160회로 설정한다. 파일을 지정한 실행과 CI 분할 실행은 80회로 유지한다. 여러 테스트가 가입 화면에서 연달아 실패하면 영상이나 파일 처리에 앞서 가입 응답이 429인지 확인한다.

새 `web/e2e/*.spec.ts` 파일은 해당 기능의 `specs`에 확장자를 제외한 이름으로 한 번만 추가한다. 영상 파일이나 FFmpeg가 필요하면 `media` 작업을 선택한다. [배정 검사](../web/scripts/check-ci-suites.mjs)는 누락되거나 중복된 파일이 있으면 `web` 작업을 실패시킨다. 다른 통합 테스트는 끝까지 실행한다.

[로컬 실행 환경](../README.md#ci-통합-테스트-재실행)을 준비하고 전체 또는 실패한 부분만 재현할 수 있다.

```sh
scripts/integration.sh
scripts/integration.sh browser accounts concurrency keyLocation
scripts/integration.sh media decode diagnostics
```

## 의존성 오류와 재시도

CI 러너의 Docker Hub 인증 오류가 여러 검사에 동시에 영향을 주는 일을 줄이기 위해 두 PostgreSQL 검사 환경은 Amazon ECR Public에서 공식 PostgreSQL 17 이미지를 받는다. Dockerfile 검사와 이미지 빌드는 같은 Buildx 설정을 사용한다. BuildKit은 `mirror.gcr.io`에서 받고, 기본 이미지도 이 미러에서 먼저 찾는다. 로컬 검증과 배포에 사용하는 기본 이미지 경로는 그대로 유지한다.

npm 다운로드 캐시와 Gradle 사용자 홈 캐시를 사용한다. Docker 이미지 작업은 `main`에서 GitHub Actions 캐시를 갱신하며 다른 브랜치에서는 읽기만 한다. [Gradle 실행 스크립트](../scripts/ci-gradle.sh)는 모든 실패 블록에 의존성 다운로드 문제와 일시적인 오류가 함께 나타날 때만 재시도한다. HTTP 429, 500, 502, 503, 504와 연결 시간 초과·초기화가 대상이다. 첫 실패 후 30~40초, 두 번째 실패 후 60~70초를 기다리며 세 번째 실패를 그대로 반환한다.

테스트·컴파일 오류나 404는 자동 재시도하지 않는다. 실패한 실행에서 가장 먼저 실패한 작업과 해당 단계의 원문을 확인한다. 서버 분석과 테스트 보고서는 `quality-reports`에, 웹 커버리지는 `web-coverage`에 저장한다. 다운로드 장애가 해소된 뒤에는 실패한 작업만 다시 실행할 수 있다. JAR 아티팩트가 만료되면 전체 워크플로를 다시 실행한다.

## 로컬 이미지 검증

[기본 빌드](../README.md#개발과-검증)로 만든 JAR을 사용해 CI의 실행 이미지를 재현한다.

```sh
scripts/test-ci-gradle.sh
docker build --check .
docker build --build-context package=./backend/build/libs -t crypcloud:ci .
scripts/check-image.sh
```

[이미지 검사](../scripts/check-image.sh)는 JAR을 꺼내 원본과 바이트 단위로 비교하고 임시 PostgreSQL과 앱을 실행한다. 세션 API 응답을 확인한 뒤 데이터 디렉터리에 H.264/AAC 영상을 생성하고 로그 디렉터리에 fMP4 HLS로 변환한다. BuildKit의 `package` 컨텍스트가 Dockerfile의 같은 이름을 가진 단계를 대체한다. `docker compose up --build`는 기존처럼 소스에서 웹과 서버를 빌드한다. 이 경로에서는 npm과 Gradle의 다운로드를 BuildKit 캐시 마운트에 보관한다. Dockerfile의 빌드 단계를 변경했다면 `docker build .`로 소스 빌드도 확인한다.

최종 이미지는 `scratch`에서 시작하므로 셸과 패키지 관리자가 없다. [Dockerfile](../Dockerfile)은 `jlink`로 Java 21 런타임을 만들고 FFmpeg와 ffprobe, JVM이 사용하는 공유 라이브러리를 빌드 대상 환경에서 수집한다. 동적으로 불러오는 모듈은 자동으로 수집되지 않을 수 있다. Java 의존성이나 코덱을 변경하면 이미지 검사와 해당 기능의 통합 테스트를 함께 실행한다.
