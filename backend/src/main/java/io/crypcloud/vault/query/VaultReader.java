package io.crypcloud.vault.query;

import io.crypcloud.vault.CurrentOwner;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class VaultReader {
    private final VaultSnapshot snapshots;
    private final long limit;

    VaultReader(VaultSnapshot snapshots, @Value("${cloud.limit}") long limit) {
        this.snapshots = snapshots;
        this.limit = limit;
    }

    public record Snapshot(UUID id, String keyCheck, long used, long limit) {}

    public Snapshot current() {
        return snapshots.load(CurrentOwner.id(), limit);
    }
}
