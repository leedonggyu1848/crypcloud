package io.crypcloud.library;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;
import java.util.UUID;

@Entity
class Folder {
    @Id UUID id;
    String ownerId;
    UUID parentId;
    String name;
    String sealedName;
    UUID trashRoot;
    java.time.Instant trashed;
    @Version long revision;
}
