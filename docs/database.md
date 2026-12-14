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

그림은 논리 관계를 포함한다. `entry.current_id`와 `original.source_id`는 각각 현재 버전과 재생 사본의 출처를 가리킨다. V1과 V2에서 이 두 열에 외래 키를 선언하지 않았다.

| 테이블 | 읽을 때 확인할 값 |
|---|---|
| account, vault | 로그인 ID와 저장소 소유자 키를 구분한다. vault에는 키 확인용 암호문, 사용량과 한도가 있다. |
| folder | parent_id로 경로를 만든다. sealed_name은 보호된 이름, trash_root는 휴지통에 넣은 하위 트리의 루트다. |
| entry | name은 표시 이름이다. revision은 변경 충돌을 검사하고 metadata_id와 metadata_revision은 표시 정보의 교체를 추적한다. |
| original | 업로드 이름, mode, size_bytes, mime, manifest, state, expires를 보관한다. V17부터 준비 중인 원본에는 [작업 번호](logging.md) operation_id가 있으며 게시·취소·만료 처리할 때 지운다. 재생 사본에는 source_id, segment_count와 선택한 playback_height가 있다. |
| part | id는 객체 ID다. (original_id, ordinal)은 유일하다. digest는 전송한 바이트의 SHA-256이다. 썸네일 순번은 -1이다. |
| staged_object | 객체를 쓰기 전에 ID와 만료 시각을 등록한다. 조각에 연결되면 임시 기록을 해제한다. |
| account_audit, usage_day, usage_start | 관리자 조치, 소유자별 UTC 일간 통계, 집계 시작 시점을 보관한다. |
| index_change | 소유자, 객체 ID, 폴더 여부별로 마지막 변경 번호와 삭제 여부를 보관한다. |

이름과 매니페스트의 보호 여부는 [암호화 구조](encryption.md)를 따른다. 이전 버전을 찾을 때는 entry_id로 원본을 모으고 source_id가 있는 재생 사본을 구분한다.

## 목록과 인덱스

일반 목록은 최대 200건을 먼저 고른 뒤 PostgreSQL의 LATERAL 조인으로 해당 원본만 조회한다. [V14](../backend/src/main/resources/db/postgresql/V14__listing_indexes.sql)는 해상도가 있는 재생본에 부분 인덱스를 추가한다. 파일 이동 시 중복 갱신을 줄이기 위해 기존 `entry_listing`의 선두 세 열과 같은 `entry_children`을 제거한다.

[V15](../backend/src/main/resources/db/postgresql/V15__entry_move_indexes.sql)는 파일 목록 인덱스의 첫 열을 폴더 ID로 바꿔 폴더 삭제 시 외래 키 검증에도 사용한다. 휴지통 보존 기간 조회 인덱스에는 삭제 시각이 있는 행만 넣는다. 마이그레이션 중 `original`과 `entry` 쓰기가 대기할 수 있어 운영 배포 시 작업 시간을 확보한다.

## 변경 동기화와 배포

- V12는 기존 객체 ID를 채운다. [V16](../backend/src/main/resources/db/postgresql/V16__application_index_events.sql)은 V13의 변경 추적 트리거 4개와 함수 2개를 제거한다. 동기화 경계 뷰와 기존 변경·삭제 기록은 유지한다. Flyway 경로에는 `classpath:db/migration`과 `classpath:db/postgresql`을 모두 포함한다.
- **V16 배포 전 구버전 서버와 예약 작업의 쓰기를 모두 중지한다.** 구버전 서버와 직접 실행한 SQL은 변경을 자동 기록할 수 없다. 운영 데이터 보정 시 같은 트랜잭션에서 해당 ID의 변경 기록도 갱신해야 한다. 구버전으로 돌아갈 때는 쓰기를 재개하기 전에 V13의 트리거와 함수를 복구하고 Flyway 이력과 앱 버전을 맞춘다.
- 트랜잭션 번호 순서와 커밋 순서는 다를 수 있다. 가장 오래된 진행 중 트랜잭션부터 다시 조회하므로 장기 트랜잭션이 있으면 이미 받은 항목도 재전송될 수 있다. 변경 테이블에는 객체별 최근 상태 한 건을 유지하며 삭제 ID도 남는다. 오래된 클라이언트가 삭제를 놓칠 수 있으므로 삭제 이력을 임의로 지우지 않는다.

- DB와 객체 저장소는 같은 시점으로 백업한다. 복원한 DB가 브라우저의 마지막 검증 기록보다 오래됐으면 다른 기기와 백업을 먼저 대조한다.
