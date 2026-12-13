package io.crypcloud.account;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@PreAuthorize("hasRole('ADMIN')")
@Transactional(readOnly = true)
class Administration {
    private final DSLContext db;
    private final long fallback;

    Administration(DSLContext db, @Value("${cloud.limit}") long fallback) {
        this.db = db;
        this.fallback = fallback;
    }

    enum Status {
        ACTIVE,
        SUSPENDED
    }

    enum Sort {
        LOGIN,
        USED,
        RATIO,
        RECENT,
        UPLOADS
    }

    record Row(
            UUID id,
            String loginId,
            String status,
            OffsetDateTime createdAt,
            OffsetDateTime lastLoginAt,
            long revision,
            long used,
            long capacity,
            Long quota,
            long uploads) {}

    record Audit(
            OffsetDateTime time,
            String actor,
            String target,
            String action,
            String before,
            String after,
            String reason,
            String result) {}

    record Change(
            Long revision,
            String reason,
            boolean confirm,
            Status status,
            Long quota,
            boolean resetQuota) {}

    private static final String COLUMNS =
            "select a.account_id,a.login_id,a.status,a.created_at,a.last_login_at,a.revision,v.used_bytes,coalesce(v.quota,cast(? as bigint)),v.quota,";
    private static final String JOIN = " from account a join vault v on a.owner_id=v.owner_id ";

    public Row detail(UUID id) {
        var row = db.fetchOne(COLUMNS + "0" + JOIN + "where a.account_id=?", fallback, id);
        if (row == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return row.into(Row.class);
    }

    public List<Row> list(
            String search, Status status, Sort sort, int page, LocalDate from, LocalDate to) {
        Usage.checkRange(from, to);
        if (page < 0 || search.length() > 32)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        String order =
                switch (sort) {
                    case LOGIN -> "a.login_id";
                    case USED -> "v.used_bytes desc";
                    case RATIO ->
                            "v.used_bytes*1.0/nullif(coalesce(v.quota,"
                                    + fallback
                                    + "),0) desc nulls last";
                    case RECENT -> "a.last_login_at desc nulls last";
                    case UPLOADS -> "10 desc";
                };
        return db.fetch(
                        COLUMNS
                                + "coalesce(u.total,0)"
                                + JOIN
                                + "left join (select owner_id,sum(uploads) total from usage_day where recorded between ? and ? group by owner_id) u on u.owner_id=a.owner_id where position(? in a.login_id)>0 and a.status=coalesce(cast(? as varchar),a.status) order by "
                                + order
                                + ",a.account_id limit 25 offset ?",
                        fallback,
                        from,
                        to,
                        Accounts.normalize(search),
                        status == null ? null : status.name(),
                        page * 25L)
                .into(Row.class);
    }

    public List<Audit> audit(int page) {
        if (page < 0) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        return db.fetch(
                        "select at_time,actor,target,action,prior,resulting,reason,result from account_audit order by at_time desc,id limit 25 offset ?",
                        page * 25L)
                .into(Audit.class);
    }

    private String state(Row row) {
        return row.status()
                + " / "
                + (row.quota() == null ? "default" : row.quota())
                + " / v"
                + row.revision();
    }

    private boolean valid(Change change, boolean revoke) {
        if (!change.confirm() || change.revision() == null || change.reason() == null) return false;
        if (change.reason().isBlank() || change.reason().length() > 240) return false;
        if (change.resetQuota() && change.quota() != null) return false;
        return revoke
                == (change.status() == null && change.quota() == null && !change.resetQuota());
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Row change(Identity actor, UUID id, Change change, boolean revoke) {
        if (!valid(change, revoke)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        db.fetch(
                "select owner_id from vault where owner_id=(select owner_id from account where account_id=?) for update",
                id);
        db.fetch("select account_id from account where account_id=? for update", id);
        var before = detail(id);
        String result = apply(actor, before, change, revoke);
        var after = detail(id);
        db.execute(
                "insert into account_audit(id,actor,target,action,prior,resulting,reason,result) values(?,?,?,?,?,?,?,?)",
                UUID.randomUUID(),
                actor.login,
                before.loginId(),
                revoke ? "REVOKE" : "UPDATE",
                state(before),
                state(after),
                change.reason(),
                result);
        if (result.equals("DENIED")) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        if (result.equals("CONFLICT")) throw new ResponseStatusException(HttpStatus.CONFLICT);
        return after;
    }

    private Long quota(Row before, Change change) {
        if (change.resetQuota()) return null;
        return change.quota() == null ? before.quota() : change.quota();
    }

    private boolean selfLock(Identity actor, UUID id, boolean revoke, String status) {
        return actor.id.equals(id) && (revoke || "SUSPENDED".equals(status));
    }

    private String apply(Identity actor, Row before, Change change, boolean revoke) {
        var id = before.id();
        Long quota = quota(before, change);
        String status = change.status() == null ? before.status() : change.status().name();
        if (selfLock(actor, id, revoke, status)) return "DENIED";
        if (change.revision() != before.revision()) return "CONFLICT";
        if ((change.resetQuota() || change.quota() != null)
                && (quota == null ? fallback : quota) < before.used()) return "CONFLICT";
        persist(id, quota, status, revoke || !status.equals(before.status()));
        return "OK";
    }

    private void persist(UUID id, Long quota, String status, boolean revoke) {
        db.execute(
                "update vault set quota=? where owner_id=(select owner_id from account where account_id=?)",
                quota,
                id);
        db.execute(
                "update account set revision=revision+1,status=?,generation=generation+? where account_id=?",
                status,
                revoke ? 1 : 0,
                id);
    }
}
