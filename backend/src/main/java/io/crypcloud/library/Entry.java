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
    boolean favorite;
    UUID currentId;
    Instant trashed;
    Instant modified;
    @Version long revision;
}
