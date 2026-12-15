package io.crypcloud.transfer.query;

import static io.crypcloud.library.OriginalState.ACTIVE;
import static io.crypdb.Tables.ENTRY;
import static io.crypdb.Tables.ORIGINAL;

import org.jooq.Condition;
import org.jooq.Field;
import org.jooq.impl.DSL;
import org.springframework.stereotype.Repository;

/** 원본과 재생 사본이 항목의 현재 버전으로 노출되는 조건을 조회들이 공유한다. */
@Repository
class CurrentVersions {
    /** ORIGINAL과 ENTRY가 이미 연결된 쿼리에서 소유자의 활성 현재 버전인 행의 조건이다. */
    Condition exposed(String owner) {
        var o = ORIGINAL;
        return o.OWNER_ID
                .eq(owner)
                .and(o.STATE.eq(ACTIVE.name()))
                .and(ENTRY.OWNER_ID.eq(owner))
                .and(ENTRY.TRASHED.isNull())
                .and(ENTRY.CURRENT_ID.eq(DSL.coalesce(o.SOURCE_ID, o.ID)));
    }

    /** LEFT JOIN으로 ENTRY가 없어도 null 대신 false가 되는 노출 여부 필드이다. */
    Field<Boolean> flag(String owner) {
        return DSL.when(exposed(owner), true).otherwise(false);
    }
}
