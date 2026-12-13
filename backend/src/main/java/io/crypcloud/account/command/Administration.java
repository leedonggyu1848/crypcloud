package io.crypcloud.account.command;

import io.crypcloud.access.AdminAccess;
import io.crypcloud.account.AccountStatus;
import io.crypcloud.account.Identity;
import io.crypcloud.domain.Failure;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@AdminAccess
class Administration {
    private final AdminRepository records;
    private final long fallback;

    Administration(AdminRepository records, @Value("${cloud.limit}") long fallback) {
        this.records = records;
        this.fallback = fallback;
    }

    enum Result {
        OK,
        DENIED,
        CONFLICT
    }

    enum Action {
        UPDATE,
        REVOKE
    }

    record AccountState(
            UUID id,
            String loginId,
            AccountStatus status,
            OffsetDateTime createdAt,
            OffsetDateTime lastLoginAt,
            long revision,
            long used,
            long capacity,
            Long quota) {
        String snapshot() {
            return status + " / " + (quota == null ? "default" : quota) + " / v" + revision;
        }

        Result check(UUID actor, Change change, Action action, long fallback) {
            if (actor.equals(id)
                    && (action == Action.REVOKE
                            || change.statusOr(status) == AccountStatus.SUSPENDED))
                return Result.DENIED;
            if (change.revision() != revision) return Result.CONFLICT;
            if (change.changesQuota() && change.capacity(fallback) < used) return Result.CONFLICT;
            return Result.OK;
        }
    }

    record Change(
            Long revision,
            String reason,
            boolean confirm,
            AccountStatus status,
            Long quota,
            boolean resetQuota) {
        boolean changesQuota() {
            return resetQuota || quota != null;
        }

        long capacity(long fallback) {
            return resetQuota ? fallback : quota;
        }

        AccountStatus statusOr(AccountStatus current) {
            return status == null ? current : status;
        }

        Long quotaOr(Long current) {
            return changesQuota() ? quota : current;
        }

        void validate(Action action) {
            if (!confirm || revision == null || reason == null)
                throw new Failure(Failure.Reason.INVALID);
            if (reason.isBlank() || reason.length() > 240 || (resetQuota && quota != null))
                throw new Failure(Failure.Reason.INVALID);
            if ((action == Action.REVOKE) != (status == null && !changesQuota()))
                throw new Failure(Failure.Reason.INVALID);
        }
    }

    private AccountState detail(UUID id) {
        return records.detail(id, fallback).orElseThrow(() -> new Failure(Failure.Reason.MISSING));
    }

    // Keep the audit entry for a denied or stale request.
    @Transactional(noRollbackFor = Failure.class)
    public AccountState change(Identity actor, UUID id, Change change, Action action) {
        change.validate(action);
        records.lock(id);
        var before = detail(id);
        var result = before.check(actor.id, change, action, fallback);
        if (result == Result.OK) {
            var status = change.statusOr(before.status());
            records.persist(
                    id,
                    change.quotaOr(before.quota()),
                    status,
                    action == Action.REVOKE || status != before.status());
        }
        var after = result == Result.OK ? detail(id) : before;
        records.log(actor.login, before, after, action, change.reason(), result);
        return switch (result) {
            case DENIED -> throw new Failure(Failure.Reason.DENIED);
            case CONFLICT -> throw new Failure(Failure.Reason.CONFLICT);
            case OK -> after;
        };
    }
}
