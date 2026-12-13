# 백엔드 구조

[애플리케이션 진입점](../backend/src/main/java/io/crypcloud/CrypCloud.java) 아래에서 기능별로 패키지를 나눈다. 파일 이름을 바꾸는 요청은 library에서 끝나지만 원본 교체는 transfer가 새 데이터를 검증한 뒤 library에 게시를 요청한다.

## 모듈과 의존 관계

| 경로 | 역할 |
|---|---|
| [access](../backend/src/main/java/io/crypcloud/access) | 계정 역할과 사용자·관리자 권한 검사 애너테이션 |
| [domain](../backend/src/main/java/io/crypcloud/domain) | 모듈이 공유하는 실패 사유와 검증 규칙 |
| [account](../backend/src/main/java/io/crypcloud/account) | 계정 생성, 인증 정보, 관리 이력과 일별 사용량 |
| [security](../backend/src/main/java/io/crypcloud/security) | Spring Security 필터, 요청 제한, 로그인·로그아웃과 CSRF |
| [vault](../backend/src/main/java/io/crypcloud/vault) | 소유자별 저장소 생성과 잠금, 용량 예약·반환, 최초 키 검증값 등록, 암호화 모드 |
| [library](../backend/src/main/java/io/crypcloud/library) | 폴더 트리, 파일 목록·이름·현재 버전, 즐겨찾기, 휴지통과 사용량 |
| [transfer](../backend/src/main/java/io/crypcloud/transfer) | 원본·조각 전송, 무결성 확인, 썸네일과 재생 사본, 만료 데이터 정리 |
| [storage](../backend/src/main/java/io/crypcloud/storage) | ObjectStore 포트, 로컬 디스크와 AWS SDK S3 구현 |
| [db/migration](../backend/src/main/resources/db/migration) | Flyway 마이그레이션과 jOOQ 코드 생성의 기준 스키마 |

`transfer`는 `vault`, `library`, `storage`를 사용하고 `library`는 `vault`와 `account`를 사용한다. 각 모듈은 JPA 엔티티와 리포지토리를 패키지 내부에 둔다. 전송을 완료할 때 [UploadPublication](../backend/src/main/java/io/crypcloud/transfer/command/UploadPublication.java)이 소유자별 잠금을 획득하고 `LibraryWrites.publish`가 같은 트랜잭션에서 수정 버전을 확인한 뒤 현재 파일을 교체한다. [ModulesTest](../backend/src/test/java/io/crypcloud/ModulesTest.java)가 순환 의존성과 허용된 모듈 참조를 검사한다.

각 기능 안에서 컨트롤러는 요청과 응답을 처리하고 서비스는 권한·트랜잭션과 작업 순서를 관리한다. 상태 변경 규칙은 엔티티와 값 객체에 둔다. 도메인에서 발생한 `Failure`는 [FailureAdvice](../backend/src/main/java/io/crypcloud/security/FailureAdvice.java)가 HTTP 오류로 변환한다. [LayersTest](../backend/src/test/java/io/crypcloud/LayersTest.java)가 컨트롤러의 영속성 직접 접근, 서비스의 HTTP 의존, 리포지토리의 서비스 역참조와 쿼리 작성 방식을 검사한다.

엔티티 조회와 변경은 Spring Data JPA를 기본으로 한다. 복합 조회, 집계, 일괄 변경과 동시성 조건이 있는 쓰기는 리포지토리에서 jOOQ 생성 필드로 작성한다. 조회 결과는 필드나 타입이 지정된 생성자로 매핑한다. JPA 리포지토리의 JPQL은 애플리케이션 컨텍스트가 시작될 때 검증한다.

`backend`에서 `./gradlew clean check bootJar`를 실행하면 [GenerateSchema](../backend/src/codegen/java/GenerateSchema.java)가 PostgreSQL 호환 모드의 임시 H2에 Flyway 마이그레이션을 적용하고 `build/generated/jooq`에 타입을 생성한다. 생성 결과는 커밋하지 않는다. 이 과정은 운영 DB에 연결하지 않는다. PostgreSQL의 잠금과 동시 쓰기 동작은 `scripts/integration.sh`에서 별도로 검증한다.

## 조회와 변경의 분리 (CQRS)

`account`, `library`, `transfer`, `vault`는 PostgreSQL 하나를 공유한다. 조회는 같은 DB에서 커밋된 결과를 바로 읽는다. 검색용 변경 이력은 같은 트랜잭션에서 갱신한다.

| 패키지 | 책임 | 예시 |
|---|---|---|
| `command` | 변경 요청 검증, 잠금, 트랜잭션과 작업 순서 | [파일 이동](../backend/src/main/java/io/crypcloud/library/command/file/MoveFiles.java), [원본 게시](../backend/src/main/java/io/crypcloud/transfer/command/UploadPublication.java) |
| `query` | 읽기 전용 트랜잭션, jOOQ 조회와 DTO 매핑 | [파일 페이지](../backend/src/main/java/io/crypcloud/library/query/file/LibraryQueries.java), [폴더 목록](../backend/src/main/java/io/crypcloud/library/query/folder/FolderViews.java), [버전·진행률](../backend/src/main/java/io/crypcloud/transfer/query/TransferQueries.java) |
| `projection` | 트랜잭션 단위 이벤트 병합과 검색 변경 기록 | [SearchProjection](../backend/src/main/java/io/crypcloud/library/projection/SearchProjection.java) |
| `domain` | 엔티티 상태 전이와 공유 값 객체 | [파일](../backend/src/main/java/io/crypcloud/library/domain/Entry.java), [원본](../backend/src/main/java/io/crypcloud/transfer/domain/Original.java) |
| `persistence` | 변경을 위한 JPA 리포지토리, 조건부·일괄 쓰기 | [버전별 일괄 변경](../backend/src/main/java/io/crypcloud/library/persistence/EntryBatch.java), [용량 예약](../backend/src/main/java/io/crypcloud/vault/persistence/VaultUsage.java) |

[경계 검사](../backend/src/test/java/io/crypcloud/CqrsTest.java)는 조회와 명령 간 상호 참조, 조회 코드의 엔티티 접근과 쓰기·잠금 호출, 트랜잭션과 HTTP 메서드 방향을 검사한다. 변경을 결정할 때 필요한 현재 상태는 명령 쪽에서 직접 확인한다. 파일 일괄 이동은 대상 폴더가 다른 항목을 한 번에 갱신한다. UPDATE 결과에 없는 항목만 추가로 조회해 같은 revision으로 이미 도착한 파일과 실패를 구분하고 실패한 ID만 입력 순서로 반환한다. 휴지통 일괄 변경은 한 건이라도 불일치하면 전체를 롤백한다.

저장소는 계정 생성 시 준비한다. 저장소가 없는 사용자의 목록 조회는 404를 반환한다. 로그인과 다운로드 사용량은 조회 트랜잭션과 분리해 기록한다. 같은 세션에서 UTC 날짜가 바뀌면 첫 성공 요청에 일별 활동을 다시 기록하며 다운로드한 바이트는 매번 합산한다.

## 명령과 이벤트 처리

파일·폴더 편집과 휴지통 명령은 [CommandPipeline](../backend/src/main/java/io/crypcloud/library/command/CommandPipeline.java)에 명령 객체와 핸들러를 전달한다. 파이프라인이 사용자 권한과 트랜잭션을 관리하고 `vault` 또는 `entry`로 잠금 범위를 선택한다. 핸들러는 소유권과 revision 등 기능별 조건을 확인한 뒤 결과와 [LibraryEvent](../backend/src/main/java/io/crypcloud/library/LibraryEvent.java)를 함께 반환한다. 일괄 이동은 UPDATE가 실제로 반환한 ID만 전달한다.

업로드 게시, 버전 복원, 재생본·썸네일 변경, 영구 삭제는 기존 트랜잭션 안에서 `LibraryEvents.collect`를 호출한다. 원본을 게시하기 전의 임시 파일과 중복 업로드 재시도는 변경 대상으로 등록하지 않는다. 객체 스토리지 호출은 DB 트랜잭션 밖에서 실행한다.

[수집기](../backend/src/main/java/io/crypcloud/library/projection/TransactionEvents.java)는 쓰기 트랜잭션마다 한 번 등록된다. 커밋 직전에 각 `LibraryProjection`에 전체 이벤트 목록을 한 번 전달한다. 검색용으로 소유자·객체 ID·파일/폴더 구분별 마지막 상태를 남기고 [IndexWriter](../backend/src/main/java/io/crypcloud/library/persistence/IndexWriter.java)가 JPA 변경을 반영한 뒤 500건 단위로 UPSERT한다. 실패하면 원본 변경도 함께 롤백한다. 외부 통신이나 새 이벤트 발행은 이 단계에서 수행하지 않는다.

## 변경과 잠금

즐겨찾기는 해당 파일만 잠그고 revision을 확인한다. 폴더 이동은 재귀 조회로 상위 경로와 순환 여부를 검증한다. 트리 변경과 용량 정산은 저장소 잠금을 유지한다. PostgreSQL에서 파일 이동과 휴지통 일괄 변경은 ID와 revision을 같은 순서의 배열 두 개로 바인딩한다. `unnest`로 같은 위치의 값끼리 쌍을 만들어 한 번의 UPDATE에서 검증한다. 배치 크기가 달라져도 SQL 형태가 일정하다.

## 검증

저장소 루트에서 다음 명령으로 테스트와 패키징을 실행한다.

```sh
(cd backend && ./gradlew clean check bootJar)
python3 -B scripts/benchmark-cqrs.py --verify-index backend/build/libs/crypcloud.jar
```

두 번째 명령은 Python 3과 Docker를 사용해 JAR마다 임시 PostgreSQL 17 컨테이너를 띄운다. [벤치마크](../scripts/benchmark-cqrs.py)는 폴더 3,000개와 파일 10,000개를 넣고 목록 조회와 이동 경합을 측정한다. [인덱스 검사](../scripts/verify_index.py)는 변경분과 삭제 반영, 커밋 순서가 뒤바뀐 경우를 확인한다. `--latency`를 추가하면 [SQL과 HTTP 지연 측정](../scripts/library_latency.py)을 수행한다.

[DB 구조](database.md) · [API 설계](api.md) · [통합 테스트](../README.md#ci-통합-테스트-재실행)
