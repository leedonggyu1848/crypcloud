package io.crypcloud.account.query;

import io.crypcloud.access.AdminAccess;
import io.crypcloud.domain.Failure;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@AdminAccess
@Transactional(readOnly = true)
class Usage {
    static final int MAX_RANGE_DAYS = 365;

    private final UsageRepository records;
    private final long fallback;

    Usage(UsageRepository records, @Value("${cloud.limit}") long fallback) {
        this.records = records;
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
                || to.isAfter(from.plusDays(MAX_RANGE_DAYS))
                || to.isAfter(LocalDate.now(ZoneOffset.UTC)))
            throw new Failure(Failure.Reason.INVALID);
    }

    public Summary report(UUID id, LocalDate from, LocalDate to) {
        checkRange(from, to);
        var now = OffsetDateTime.now(ZoneOffset.UTC);
        var started = records.started().withOffsetSameInstant(ZoneOffset.UTC);
        var current = records.current(id, fallback);
        if (id != null && current.accounts() == 0) throw new Failure(Failure.Reason.MISSING);
        var joined = new HashMap<LocalDate, Long>();
        var start = from.isBefore(started.toLocalDate()) ? started.toLocalDate() : from;
        records.signups(id, start, to)
                .forEach(
                        time ->
                                joined.merge(
                                        time.withOffsetSameInstant(ZoneOffset.UTC).toLocalDate(),
                                        1L,
                                        Long::sum));
        var counts = records.days(id, from, to);
        var days =
                from.datesUntil(to.plusDays(1))
                        .map(
                                date -> {
                                    var row = counts.get(date);
                                    return new Day(
                                            date,
                                            !date.isBefore(started.toLocalDate()),
                                            joined.getOrDefault(date, 0L),
                                            row == null ? 0 : row.active(),
                                            row == null ? 0 : row.uploads(),
                                            row == null ? 0 : row.transferred());
                                })
                        .toList();
        long active = records.active(id, from, to);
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
}
