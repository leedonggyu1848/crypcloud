package io.crypcloud.library;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;
import java.time.Instant;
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

    void display(String value) {
        name = value;
        metadataId = UUID.randomUUID();
        metadataRevision++;
    }
}
