package io.crypcloud.transfer.command;

import io.crypcloud.storage.ObjectStore;
import io.crypcloud.transfer.persistence.StagedObjects;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
record Staging(StagedObjects records, ObjectStore store) {
    // A crash between the PUT and commit leaves a durable cleanup record.
    void write(byte[] data, java.util.function.Predicate<UUID> publish) {
        UUID id = stage(data);
        boolean linked = false;
        try {
            linked = publish.test(id);
        } finally {
            if (!linked) discard(id);
        }
    }

    private void discard(UUID id) {
        // A commit with an ambiguous outcome may already own this object.
        if (records.lock(id)) {
            store.delete(id);
            records.delete(id);
        }
    }

    UUID stage(byte[] data) {
        UUID id = UUID.randomUUID();
        records.insert(id, OffsetDateTime.now().plus(Duration.ofHours(1)));
        store.put(id, data);
        return id;
    }

    void claim(UUID id) {
        if (!records.claim(id, OffsetDateTime.now()))
            throw new IllegalStateException("Staging expired");
    }

    void sweep() {
        var batch = records.expired(OffsetDateTime.now());
        if (!batch.isEmpty()) {
            store.deleteBatch(batch);
            records.deleteBatch(batch);
        }
    }
}
