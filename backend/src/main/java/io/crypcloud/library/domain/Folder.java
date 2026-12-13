package io.crypcloud.library.domain;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;
import java.util.UUID;

@Entity
public class Folder {
    @Id private UUID id;
    private String ownerId;
    private UUID parentId;
    String name;
    String sealedName;
    private UUID trashRoot;
    private java.time.Instant trashed;
    @Version private long revision;

    public UUID id() {
        return id;
    }

    public UUID parentId() {
        return parentId;
    }

    public String name() {
        return name;
    }

    public String sealedName() {
        return sealedName;
    }

    public UUID trashRoot() {
        return trashRoot;
    }

    public java.time.Instant trashed() {
        return trashed;
    }

    public long revision() {
        return revision;
    }

    protected Folder() {}

    public static Folder create(String owner) {
        var f = new Folder();
        f.id = UUID.randomUUID();
        f.ownerId = owner;
        return f;
    }

    public Directory directory() {
        return new Directory(id, parentId, name, revision, trashRoot != null, sealedName);
    }

    public void move(UUID parent) {
        parentId = parent;
    }

    public void trash(java.time.Instant now) {
        trashed = now;
        trashRoot = id;
    }

    public void restore() {
        trashRoot = null;
        trashed = null;
    }

    public void restoreName(String restored) {
        name = restored;
    }
}
