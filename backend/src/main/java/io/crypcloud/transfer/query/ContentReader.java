package io.crypcloud.transfer.query;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.vault.CurrentOwner;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional(readOnly = true)
public class ContentReader {
    public record Description(String manifest, List<String> digests) {
        public Description {
            digests = List.copyOf(digests);
        }
    }

    private final ContentQueries records;
    private final ObjectStore store;

    ContentReader(ContentQueries records, ObjectStore store) {
        this.records = records;
        this.store = store;
    }

    public Description describe(UUID id) {
        var file = records.active(CurrentOwner.id(), id);
        return new Description(file.manifest(), records.digests(id));
    }

    // Finish owner and current-version checks before opening the object store.
    @Transactional(readOnly = true, propagation = Propagation.NOT_SUPPORTED)
    public byte[] read(UUID id, int index) {
        var part = records.locate(CurrentOwner.id(), id, index);
        var bytes = store.get(part.id());
        if (index == ContentRules.THUMBNAIL_INDEX)
            require(bytes.length <= ContentRules.MAX_THUMBNAIL_BYTES);
        require(ContentRules.digest(bytes).equals(part.digest()));
        return bytes;
    }
}
