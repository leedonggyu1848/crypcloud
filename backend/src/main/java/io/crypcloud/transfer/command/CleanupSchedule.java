package io.crypcloud.transfer.command;

import io.crypcloud.observability.Context;
import io.crypcloud.vault.command.Vaults;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
record CleanupSchedule(
        Vaults vaults,
        Cleanup cleanup,
        Staging staging,
        io.crypcloud.observability.Telemetry telemetry) {
    @Scheduled(fixedDelayString = "PT15M", initialDelayString = "PT1M")
    public void sweep() {
        Context.worker(java.util.UUID.randomUUID(), this::run);
    }

    private void run() {
        boolean completed = false;
        try {
            staging.sweep();
            for (var owner : vaults.owners()) cleanup.sweepOwner(owner);
            completed = true;
        } finally {
            if (!completed) telemetry.cleanupFailed();
        }
    }
}
