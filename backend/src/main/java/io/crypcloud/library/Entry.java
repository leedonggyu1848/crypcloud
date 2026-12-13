package io.crypcloud.library;

import static io.crypcloud.domain.Failure.require;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

@Entity
class Entry {
    @Id UUID id;
    String ownerId;
    UUID folderId;
    String name;
    UUID metadataId;
    long metadataRevision;

    boolean favorite;
    UUID currentId;
    Instant trashed;
    Instant modified;
    @Version long revision;

    void verifyMetadata(UUID expectedId, long expectedRevision) {
        require(metadataRevision == expectedRevision && Objects.equals(metadataId, expectedId));
    }

    void checkEditable(long expected) {
        require(currentId != null && trashed == null && revision == expected);
    }

    void changeTrash(long expected, boolean restore) {
        require(revision == expected && currentId != null && (trashed != null) == restore);
        trashed = restore ? null : Instant.now();
    }

    void display(FileName value) {
        name = value.value();
        metadataId = UUID.randomUUID();
        metadataRevision++;
    }
}
