package io.crypcloud.transfer;

import static io.crypcloud.domain.Failure.missing;
import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.Library;
import io.crypcloud.library.OriginalState;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.vault.Vaults;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional(readOnly = true)
class ContentReader {
    record Description(String manifest, List<String> digests) {}

    private final org.springframework.transaction.support.TransactionTemplate reads;
    private final Originals originals;
    private final Vaults vaults;
    private final Library library;
    private final Parts parts;
    private final ObjectStore store;

    ContentReader(
            Originals originals,
            Vaults vaults,
            Library library,
            Parts parts,
            ObjectStore store,
            org.springframework.transaction.PlatformTransactionManager manager) {
        reads = new org.springframework.transaction.support.TransactionTemplate(manager);
        reads.setReadOnly(true);
        this.originals = originals;
        this.vaults = vaults;
        this.library = library;
        this.parts = parts;
        this.store = store;
    }

    List<Original> copies(UUID source, OriginalState state) {
        return originals.findBySourceIdAndOwnerIdAndState(source, vaults.owner(), state);
    }

    boolean hasCopy(UUID sourceId, Integer height) {
        return copies(sourceId, OriginalState.ACTIVE).stream()
                .anyMatch(copy -> Objects.equals(copy.playbackHeight, height));
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    Original locked(UUID id) {
        return originals.findLockedByIdAndOwnerId(id, vaults.owner()).orElseThrow(Failure::missing);
    }

    Original owned(UUID id) {
        return originals.findByIdAndOwnerId(id, vaults.owner()).orElseThrow(Failure::missing);
    }

    Original active(UUID id) {
        var o = owned(id);
        requireActive(o);
        return o;
    }

    void requireActive(Original o) {
        if (!o.active()) throw missing();
        library.requireCurrent(o.entryId, o.sourceId == null ? o.id : o.sourceId);
    }

    public Description describe(UUID id) {
        var o = active(id);
        return new Description(o.manifest, parts.digests(id));
    }

    private Part locate(UUID id, int index) {
        var o = active(id);
        if (index < 0 && (index != -1 || !o.allowsThumbnail())) throw missing();
        return parts.findByOriginalIdAndOrdinal(id, index).orElseThrow(Failure::missing);
    }

    @Transactional(
            propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public byte[] read(UUID id, int index) {
        var p = java.util.Objects.requireNonNull(reads.execute(status -> locate(id, index)));
        var bytes = store.get(p.id);
        if (p.ordinal == -1) require(bytes.length <= 524288);
        require(Part.digest(bytes).equals(p.digest));
        return bytes;
    }
}
