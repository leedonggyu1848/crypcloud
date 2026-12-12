package io.crypcloud.library;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
record CleanupSchedule(VaultRepository owners, Cleanup cleanup) {
    @Scheduled(fixedDelayString = "PT15M", initialDelayString = "PT1M")
    public void sweep() {
        for (var owner : owners.findAll()) cleanup.sweepOwner(owner.ownerId);
    }
}
