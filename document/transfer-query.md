# transfer.query 현재 버전 노출 조건 (#70)

- `CurrentVersion.exposed(owner)`: ACTIVE, 원본·ENTRY 소유자, 휴지통 아님, `ENTRY.CURRENT_ID = COALESCE(source_id, id)` 조건을 공유한다.
- `CurrentVersion.flag(owner)`: LEFT JOIN으로 ENTRY가 없어도 false를 반환하는 SELECT 필드(`CASE WHEN`).
- `ContentQueries`는 WHERE에서, `TransferViews.lookup`은 SELECT 필드로 사용한다. JOIN/WHERE 위치, 썸네일 검사, OPEN 만료 처리는 각 호출자가 유지한다.
- 검증: `RenditionTest.contentAndProgressShareCurrentVersionExposure`(OPEN 진행률 가능·콘텐츠 불가, 휴지통, 다른 소유자).
