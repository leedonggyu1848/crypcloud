# CI 실행과 실패 진단

[GitHub Actions 워크플로](../.github/workflows/ci.yml)는 PR을 열거나 갱신할 때, main에 푸시할 때, 수동으로 실행할 때 동작한다. PR이 없는 작업 브랜치의 푸시에는 자동 실행하지 않는다. 같은 PR을 갱신하면 진행 중이던 이전 실행을 취소한다.

## 검증 순서

| 작업 | 검증 범위 | 선행 작업 |
|---|---|---|
| `quality` | 웹 검사, 검색 인덱스·선택 기능 제외 검사, 웹 빌드, 서버 정적 분석·테스트·커버리지, PostgreSQL 인덱스 검증, npm 감사 | 없음 |
| `infrastructure` | actionlint, ShellCheck, Gradle 재시도 정책 테스트, 기본·모니터링 Compose 설정, Dockerfile 정적 검사 | 없음 |
| `integration (current)` | 빈 PostgreSQL에서 API 계약 재생성과 Chrome 통합 테스트 | quality |
| `integration (upgrade)` | 고정된 V7에서 데이터를 생성한 뒤 현재 버전으로 이전하고 계약과 계정·복호화 동작 확인 | quality |
| `image` | 실행 이미지 빌드, JAR 해시, 비루트 사용자, 데이터·로그 디렉터리 쓰기 권한, FFmpeg·ffprobe 확인 | quality, infrastructure |

`quality`는 웹 자산을 포함한 현재 버전 JAR을 한 번 생성한다. 성공하면 같은 실행의 `application` 아티팩트로 7일간 보관한다. 두 통합 테스트는 별도 러너와 DB에서 동일한 JAR로 실행한다. 한쪽이 실패해도 다른 쪽은 계속 실행한다. 업그레이드용 구버전 빌드는 해당 작업에서만 수행한다. [통합 테스트 재실행](../README.md#ci-통합-테스트-재실행)을 참고한다.

## 의존성 오류와 재시도

npm 다운로드 캐시와 Gradle 사용자 홈 캐시를 사용한다. Docker 이미지 작업은 GitHub Actions 캐시에 실행 레이어를 저장한다. [Gradle 실행 스크립트](../scripts/ci-gradle.sh)는 모든 실패 블록에 의존성 다운로드 문제와 일시적인 오류가 함께 나타날 때만 재시도한다. HTTP 429, 500, 502, 503, 504와 연결 시간 초과·초기화가 대상이다. 첫 실패 후 30~40초, 두 번째 실패 후 60~70초를 기다리며 세 번째 실패를 그대로 반환한다.

테스트·컴파일 오류나 404는 자동 재시도하지 않는다. 실패한 실행에서 가장 먼저 실패한 작업과 해당 단계의 원문을 확인한다. 서버 분석과 테스트 보고서는 `quality-reports`에 저장한다. 다운로드 장애가 해소된 뒤에는 실패한 작업만 다시 실행할 수 있다. JAR 아티팩트가 만료되면 전체 워크플로를 다시 실행한다.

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
