package io.crypcloud.account.query;

import io.crypcloud.access.AdminAccess;
import io.crypcloud.account.AccountStatus;
import io.crypcloud.account.LoginId;
import io.crypcloud.account.domain.Row;
import io.crypcloud.domain.Failure;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@AdminAccess
@Transactional(readOnly = true)
class AdminQueries {
    private final AdminViews records;
    private final long fallback;

    AdminQueries(AdminViews records, @Value("${cloud.limit}") long fallback) {
        this.records = records;
        this.fallback = fallback;
    }

    enum Sort {
        LOGIN,
        USED,
        RATIO,
        RECENT,
        UPLOADS
    }

    record Audit(
            OffsetDateTime time,
            String actor,
            String target,
            String action,
            String before,
            String after,
            String reason,
            String result) {}

    public Row detail(UUID id) {
        return records.detail(id, fallback).orElseThrow(() -> new Failure(Failure.Reason.MISSING));
    }

    public List<Row> list(
            String search,
            AccountStatus status,
            Sort sort,
            int page,
            LocalDate from,
            LocalDate to) {
        Usage.checkRange(from, to);
        if (page < 0 || search.length() > 32) throw new Failure(Failure.Reason.INVALID);
        return records.list(LoginId.normalize(search), status, sort, page, from, to, fallback);
    }

    public List<Audit> audit(int page) {
        if (page < 0) throw new Failure(Failure.Reason.INVALID);
        return records.audit(page);
    }
}
