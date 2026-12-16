# DB 구조

PostgreSQL은 파일의 소유 관계, 버전, 길이와 조각별 검증 정보를 관리한다. 파일 바이트는 별도 객체 저장소에 둔다. [공통 마이그레이션](../backend/src/main/resources/db/migration)과 [PostgreSQL 전용 마이그레이션](../backend/src/main/resources/db/postgresql)을 함께 읽어야 운영 스키마를 확인할 수 있다.

## 주요 관계

```mermaid
erDiagram
    VAULT ||--o| ACCOUNT : owner_id
    VAULT ||--o{ FOLDER : owner_id
    VAULT ||--o{ ENTRY : owner_id
    FOLDER o|--o{ FOLDER : parent_id
    FOLDER o|--o{ ENTRY : folder_id
    ENTRY ||--o{ ORIGINAL : entry_id
    ORIGINAL o|--o{ ORIGINAL : source_id
    ORIGINAL ||--o{ PART : original_id
```

그림은 논리 관계를 포함한다. `entry.current_id`와 `original.source_id`는 각각 현재 버전과 재생 사본의 출처를 가리킨다. 두 열에는 외래 키 제약이 없다.

| 테이블 | 읽을 때 확인할 값 |
|---|---|
| account, vault | 로그인 ID와 저장소 소유자 키를 구분한다. vault에는 키 확인용 암호문, 사용량과 한도가 있다. |
| folder | parent_id로 경로를 만든다. sealed_name은 보호된 이름, trash_root는 휴지통에 넣은 하위 트리의 루트다. |
| entry | name은 표시 이름이다. revision은 변경 충돌을 검사하고 metadata_id와 metadata_revision은 표시 정보의 교체를 추적한다. |
| original | 업로드 이름, mode, size_bytes, mime, manifest, state, expires를 보관한다. operation_id는 업로드 중에만 사용하는 [작업 번호](logging.md)다. 재생 사본에는 source_id, segment_count와 선택한 playback_height가 있다. |
| part | id는 객체 ID다. (original_id, ordinal)은 유일하다. digest는 전송한 바이트의 SHA-256이다. 썸네일 순번은 -1이다. |
| staged_object | 객체를 쓰기 전에 ID와 만료 시각을 등록한다. 조각에 연결되면 임시 기록을 해제한다. |
| account_audit, usage_day, usage_start | 관리자 조치, 소유자별 UTC 일간 통계, 집계 시작 시점을 보관한다. |
| index_change | 소유자, 객체 ID, 폴더 여부별로 마지막 변경 번호와 삭제 여부를 보관한다. |

이름과 매니페스트의 보호 여부는 [암호화 구조](encryption.md)를 따른다. 이전 버전을 찾을 때는 entry_id로 원본을 모으고 source_id가 있는 재생 사본을 구분한다.

## 목록과 동기화

일반 목록은 최대 200건을 먼저 고른 뒤 PostgreSQL의 LATERAL 조인으로 해당 원본만 조회한다. `entry_by_folder`는 폴더 ID가 첫 열이라 폴더 삭제 시 외래 키 검사에도 쓰인다. `original_renditions`는 해상도가 있는 사본만, `entry_trash_expiry`는 삭제 시각이 있는 파일만 포함한다.

앱은 객체를 변경한 트랜잭션에서 `index_change`도 갱신한다. **직접 SQL로 데이터를 보정할 때도 같은 트랜잭션에서 변경 기록을 갱신한다.** 오래된 클라이언트가 삭제를 놓치지 않도록 삭제 ID를 유지한다.

트랜잭션 번호 순서와 커밋 순서는 다를 수 있다. 가장 오래된 진행 중 트랜잭션부터 다시 조회하므로 장기 트랜잭션이 있으면 이미 받은 항목도 재전송될 수 있다.

## 초기화와 복원

Flyway는 빈 DB에 [V1 공통 스키마](../backend/src/main/resources/db/migration/V1__schema.sql)를 적용한다. PostgreSQL에서는 [V1.1](../backend/src/main/resources/db/postgresql/V1_1__indexes_and_snapshot.sql)이 부분 인덱스 3개와 트랜잭션 스냅샷 기반의 `index_boundary` 뷰를 설정한다. H2 테스트와 jOOQ 코드 생성은 V1의 고정 경계값을 사용한다. 다음 스키마 변경은 V2부터 추가한다.

DB와 객체 저장소는 같은 시점으로 백업한다. 복원한 DB가 브라우저의 마지막 검증 기록보다 오래됐으면 다른 기기와 백업을 먼저 대조한다.
