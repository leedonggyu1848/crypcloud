package io.crypcloud.library;

import static io.crypcloud.library.Library.missing;
import static io.crypcloud.library.Library.require;
import static io.crypcloud.library.Original.State.ACTIVE;

import io.crypcloud.storage.ObjectStore;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@PreAuthorize("hasRole('USER')")
@Transactional(readOnly = true)
class ContentReader {
    record Description(String manifest, List<String> digests) {}

    private final Originals originals;
    private final Vaults vaults;
    private final Library library;
    private final Parts parts;
    private final ObjectStore store;

    ContentReader(
            Originals originals, Vaults vaults, Library library, Parts parts, ObjectStore store) {
        this.originals = originals;
        this.vaults = vaults;
        this.library = library;
        this.parts = parts;
        this.store = store;
    }

    Original owned(UUID id) {
        return originals.findByIdAndOwnerId(id, vaults.owner()).orElseThrow(Library::missing);
    }

    Original active(UUID id) {
        var o = owned(id);
        var e = library.entry(o.entryId);
        if (o.state != ACTIVE
                || e.trashed != null
                || !Objects.equals(o.sourceId == null ? id : o.sourceId, e.currentId))
            throw missing();
        return o;
    }

    public Description describe(UUID id) {
        var o = active(id);
        return new Description(
                o.manifest,
                parts.findByOriginalIdOrderByOrdinal(id).stream()
                        .filter(p -> p.ordinal >= 0)
                        .map(p -> p.digest)
                        .toList());
    }

    public byte[] read(UUID id, int index) {
        var o = active(id);
        if (index < 0 && (index != -1 || !o.allowsThumbnail())) throw missing();
        var p = parts.findByOriginalIdAndOrdinal(id, index).orElseThrow(Library::missing);
        var bytes = store.get(p.id);
        require(Part.digest(bytes).equals(p.digest));
        return bytes;
    }
}
