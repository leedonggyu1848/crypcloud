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
| `image` | 실행 이미지 빌드, JAR 해시, 비루트 사용자, 데이터·로그 디렉터리 쓰기 권한, FFmpeg·ffprobe 확인 | Buildx 준비는 즉시 시작하고 이미지 빌드는 `build` 성공 후 시작 |

`build`는 `npm run build`에서 `tsc -b`를 한 번 실행한다. 완성된 JAR은 `application` 아티팩트로 7일간 보관한다. `integration`, `postgres`, `image`가 같은 실행의 JAR을 사용한다. 전체 CI의 성공 여부는 모든 작업 결과로 판단한다.

`integration`과 `image`는 러너를 미리 준비한 뒤 `actions: read` 권한으로 현재 실행의 `build` 결과를 확인한다. `build`가 실패하면 두 작업도 중단한다. 워크플로 전체 3분 이내가 목표이며, 병렬 러너가 부족하거나 의존성 다운로드를 재시도하면 더 걸릴 수 있다.

## Chrome 통합 테스트

일반 기능은 4개, 영상 관련 기능은 8개 작업으로 나눈다. 각 작업은 별도 러너에서 PostgreSQL과 서버를 띄우고 Playwright 워커 2개로 실행한다. 영상 작업만 FFmpeg로 테스트 영상을 생성한다. API 계약 재생성과 변경 검사는 일반 기능의 첫 번째 작업에서 한 번 수행한다.

[통합 스크립트](../scripts/integration.sh)의 영상 파일 목록과 일치하는 테스트는 `media`, 나머지는 모두 `browser`에 포함한다. 새 테스트가 FFmpeg나 영상 파일을 사용하면 이 목록에 추가한다. 분할 수를 바꿀 때는 각 그룹의 작업 번호를 1부터 전체 개수까지 빠짐없이 지정한다. 한 작업이 실패해도 다른 작업은 끝까지 실행한다.

[로컬 실행 환경](../README.md#ci-통합-테스트-재실행)을 준비하고 전체 또는 실패한 부분만 재현할 수 있다.

```sh
scripts/integration.sh
scripts/integration.sh browser 1/4
scripts/integration.sh media 8/8
```

## 의존성 오류와 재시도

npm 다운로드 캐시와 Gradle 사용자 홈 캐시를 사용한다. Docker 이미지 작업은 `main`에서 GitHub Actions 캐시를 갱신하며 다른 브랜치에서는 읽기만 한다. [Gradle 실행 스크립트](../scripts/ci-gradle.sh)는 모든 실패 블록에 의존성 다운로드 문제와 일시적인 오류가 함께 나타날 때만 재시도한다. HTTP 429, 500, 502, 503, 504와 연결 시간 초과·초기화가 대상이다. 첫 실패 후 30~40초, 두 번째 실패 후 60~70초를 기다리며 세 번째 실패를 그대로 반환한다.

테스트·컴파일 오류나 404는 자동 재시도하지 않는다. 실패한 실행에서 가장 먼저 실패한 작업과 해당 단계의 원문을 확인한다. 서버 분석과 테스트 보고서는 `quality-reports`에, 웹 커버리지는 `web-coverage`에 저장한다. 다운로드 장애가 해소된 뒤에는 실패한 작업만 다시 실행할 수 있다. JAR 아티팩트가 만료되면 전체 워크플로를 다시 실행한다.

## 로컬 이미지 검증

[기본 빌드](../README.md#개발과-검증)로 만든 JAR을 사용해 CI의 실행 이미지를 재현한다.

```sh
scripts/test-ci-gradle.sh
docker build --check .
docker build --build-context package=./backend/build/libs -t crypcloud:ci .
sha256sum backend/build/libs/crypcloud.jar
docker run --rm --entrypoint sha256sum crypcloud:ci /app/crypcloud.jar
```

두 해시가 같아야 한다. BuildKit의 `package` 컨텍스트가 Dockerfile의 같은 이름을 가진 단계를 대체한다. `docker compose up --build`는 기존처럼 소스에서 웹과 서버를 빌드한다. 이 경로에서는 npm과 Gradle의 다운로드를 BuildKit 캐시 마운트에 보관한다. Dockerfile의 빌드 단계를 변경했다면 `docker build .`로 소스 빌드도 확인한다.
