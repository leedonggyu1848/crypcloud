package io.crypcloud.library.domain;

import static io.crypcloud.domain.Failure.require;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.Objects;
import java.util.UUID;

@Entity
public class Entry {
    @Id private UUID id;
    private String ownerId;
    private UUID folderId;
    private String name;
    private UUID metadataId;
    private long metadataRevision;

    private boolean favorite;
    private UUID currentId;
    private Instant trashed;
    private Instant modified;
    @Version private long revision;

    public void verifyMetadata(UUID expectedId, long expectedRevision) {
        require(metadataRevision == expectedRevision && Objects.equals(metadataId, expectedId));
    }

    public void checkEditable(long expected) {
        require(currentId != null && trashed == null && revision == expected);
    }

    public void changeTrash(long expected, boolean restore) {
        require(revision == expected && currentId != null && (trashed != null) == restore);
        trashed = restore ? null : Instant.now();
    }

    private void display(FileName value) {
        name = value.value();
        metadataId = UUID.randomUUID();
        metadataRevision++;
    }

    public UUID id() {
        return id;
    }

    public String ownerId() {
        return ownerId;
    }

    public UUID folderId() {
        return folderId;
    }

    public String name() {
        return name;
    }

    public UUID currentId() {
        return currentId;
    }

    public Instant trashed() {
        return trashed;
    }

    public long revision() {
        return revision;
    }

    protected Entry() {}

    public static Entry draft(String owner, UUID folder, String value) {
        var e = new Entry();
        e.id = UUID.randomUUID();
        e.ownerId = owner;
        e.folderId = folder;
        e.name = value;
        e.modified = Instant.now();
        return e;
    }

    public void publish(UUID version, FileName replacement) {
        if (replacement != null) display(replacement);
        currentId = version;
        modified = Instant.now();
    }

    public void edit(UUID folder, FileName replacement) {
        folderId = folder;
        if (replacement != null) display(replacement);
        modified = Instant.now();
    }

    public void favorite(boolean enabled) {
        favorite = enabled;
    }

    public void detach() {
        require(trashed != null);
        folderId = null;
        currentId = null;
        trashed = null;
    }
}
