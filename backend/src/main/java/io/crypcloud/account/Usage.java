package io.crypcloud.account;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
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
class Usage {
    private final DSLContext db;
    private final long fallback;

    Usage(DSLContext db, @Value("${cloud.limit}") long fallback) {
        this.db = db;
        this.fallback = fallback;
    }

    record Day(
            LocalDate date,
            boolean collected,
            long signups,
            long active,
            long uploads,
            long transferred) {}

    record Current(long accounts, long suspended, long used, long capacity, long files) {}

    record Summary(
            OffsetDateTime asOf,
            OffsetDateTime started,
            Current current,
            long active,
            long signups,
            long uploads,
            long transferred,
            List<Day> days) {
        Summary {
            days = List.copyOf(days);
        }
    }

    static void checkRange(LocalDate from, LocalDate to) {
        if (to.isBefore(from)
                || to.isAfter(from.plusDays(365))
                || to.isAfter(LocalDate.now(ZoneOffset.UTC)))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    }

    public Summary report(UUID id, LocalDate from, LocalDate to) {
        checkRange(from, to);
        var now = OffsetDateTime.now(ZoneOffset.UTC);
        var started =
                db.fetch("select started from usage_start")
                        .getFirst()
                        .get(0, OffsetDateTime.class)
                        .withOffsetSameInstant(ZoneOffset.UTC);
        var current = current(id);
        var joined =
                signups(
                        id,
                        from.isBefore(started.toLocalDate()) ? started.toLocalDate() : from,
                        to);
        String scope =
                " from usage_day u join account a on a.owner_id=u.owner_id where a.account_id=coalesce(cast(? as uuid),a.account_id) and recorded between ? and ?";
        var counts =
                db.fetch(
                                "select recorded,count(*),sum(uploads),sum(transferred)"
                                        + scope
                                        + " group by recorded",
                                id,
                                from,
                                to)
                        .collect(
                                java.util.stream.Collectors.toMap(
                                        r -> r.get(0, LocalDate.class), r -> r));
        var days =
                from.datesUntil(to.plusDays(1))
                        .map(
                                date -> {
                                    var row = counts.get(date);
                                    return new Day(
                                            date,
                                            !date.isBefore(started.toLocalDate()),
                                            joined.getOrDefault(date, 0L),
                                            row == null ? 0 : row.get(1, Long.class),
                                            row == null ? 0 : row.get(2, Long.class),
                                            row == null ? 0 : row.get(3, Long.class));
                                })
                        .toList();
        long active =
                db.fetch("select count(distinct u.owner_id)" + scope, id, from, to)
                        .getFirst()
                        .get(0, Long.class);
        return new Summary(
                now,
                started,
                current,
                active,
                days.stream().mapToLong(Day::signups).sum(),
                days.stream().mapToLong(Day::uploads).sum(),
                days.stream().mapToLong(Day::transferred).sum(),
                days);
    }

    private java.util.Map<LocalDate, Long> signups(UUID id, LocalDate from, LocalDate to) {
        var joined = new HashMap<LocalDate, Long>();
        db.fetch(
                        "select created_at from account where account_id=coalesce(cast(? as uuid),account_id) and created_at>=cast(? as timestamp with time zone) and created_at<cast(? as timestamp with time zone) and account_role='USER'",
                        id,
                        from.atStartOfDay().atOffset(ZoneOffset.UTC),
                        to.plusDays(1).atStartOfDay().atOffset(ZoneOffset.UTC))
                .forEach(
                        r ->
                                joined.merge(
                                        r.get(0, OffsetDateTime.class)
                                                .withOffsetSameInstant(ZoneOffset.UTC)
                                                .toLocalDate(),
                                        1L,
                                        Long::sum));
        return joined;
    }

    private Current current(UUID id) {
        var current =
                db.fetch(
                                """
select count(*), count(case when a.status='SUSPENDED' then 1 end),
       coalesce(sum(v.used_bytes),0), coalesce(sum(coalesce(v.quota,cast(? as bigint))),0),
       coalesce(sum((select count(*) from entry e where e.owner_id=a.owner_id
           and e.current_id is not null and e.trashed is null)),0)
from account a join vault v on a.owner_id=v.owner_id
where a.account_id=coalesce(cast(? as uuid),a.account_id)
""",
                                fallback,
                                id)
                        .getFirst()
                        .into(Current.class);
        if (id != null && current.accounts() == 0)
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        return current;
    }
}
