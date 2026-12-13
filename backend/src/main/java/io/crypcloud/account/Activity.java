package io.crypcloud.account;

import java.time.LocalDate;
import java.time.ZoneOffset;
import org.jooq.DSLContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Activity {
    private final DSLContext db;

    Activity(DSLContext db) {
        this.db = db;
    }

    @Transactional
    public void record(String owner, int uploads, long bytes) {
        var day = LocalDate.now(ZoneOffset.UTC);
        db.execute(
                "insert into usage_day(owner_id,recorded) values(?,?) on conflict do nothing",
                owner,
                day);
        if (uploads != 0 || bytes != 0)
            db.execute(
                    "update usage_day set uploads=uploads+?,transferred=transferred+? where owner_id=? and recorded=?",
                    uploads,
                    bytes,
                    owner,
                    day);
    }

    @org.springframework.scheduling.annotation.Scheduled(cron = "0 5 0 * * *", zone = "UTC")
    @Transactional
    public void expire() {
        var cutoff = LocalDate.now(ZoneOffset.UTC).minusDays(365);
        db.execute("delete from usage_day where recorded<?", cutoff);
        db.execute(
                "update usage_start set started=cast(? as timestamp with time zone) where started<cast(? as timestamp with time zone)",
                cutoff.atStartOfDay().atOffset(ZoneOffset.UTC),
                cutoff.atStartOfDay().atOffset(ZoneOffset.UTC));
    }
}
