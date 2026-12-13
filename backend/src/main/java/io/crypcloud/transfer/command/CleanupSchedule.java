package io.crypcloud.transfer.command;

import io.crypcloud.vault.command.Vaults;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
record CleanupSchedule(Vaults vaults, Cleanup cleanup, Staging staging) {
    @Scheduled(fixedDelayString = "PT15M", initialDelayString = "PT1M")
    public void sweep() {
        staging.sweep();
        for (var owner : vaults.owners()) cleanup.sweepOwner(owner);
    }
}
