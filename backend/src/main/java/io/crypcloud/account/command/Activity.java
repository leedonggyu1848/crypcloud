package io.crypcloud.account.command;

import io.crypcloud.account.persistence.ActivityRepository;
import java.time.LocalDate;
import java.time.ZoneOffset;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Activity {
    static final int RETENTION_DAYS = 365;

    private final ActivityRepository records;

    Activity(ActivityRepository records) {
        this.records = records;
    }

    @Transactional
    public LocalDate record(String owner, int uploads, long bytes) {
        var day = LocalDate.now(ZoneOffset.UTC);
        records.record(owner, day, uploads, bytes);
        return day;
    }

    @org.springframework.scheduling.annotation.Scheduled(cron = "0 5 0 * * *", zone = "UTC")
    @Transactional
    public void expire() {
        var cutoff = LocalDate.now(ZoneOffset.UTC).minusDays(RETENTION_DAYS);
        records.expire(cutoff);
    }
}
