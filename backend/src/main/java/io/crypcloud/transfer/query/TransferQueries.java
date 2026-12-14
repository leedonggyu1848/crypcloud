package io.crypcloud.transfer.query;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.OriginalState;
import io.crypcloud.observability.Context;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.vault.CurrentOwner;
import io.crypcloud.vault.Mode;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional(readOnly = true)
public class TransferQueries {
    private final TransferViews views;

    TransferQueries(TransferViews views) {
        this.views = views;
    }

    public record Version(UUID id, long size, Mode mode, Instant replaced, Instant expires) {}

    public record Progress(int completed, boolean published, UUID entryId) {}

    public record Rendition(UUID id, int height, long size) {}

    public List<Version> versions(UUID entry) {
        String owner = CurrentOwner.id();
        if (!views.live(owner, entry)) throw Failure.missing();
        return views.history(owner, entry);
    }

    public List<Rendition> renditions(UUID id) {
        String owner = CurrentOwner.id();
        var file = views.lookup(owner, id);
        if (!file.visible()) throw Failure.missing();
        require(file.source() == null);
        return views.copies(owner, id);
    }

    public Progress progress(UUID id) {
        var file = views.lookup(CurrentOwner.id(), id);
        Context.operation(file.operation());
        require(file.source() == null);
        if (file.state() == OriginalState.ACTIVE) {
            if (!file.visible()) throw Failure.missing();
            return new Progress(ContentRules.count(file.bytes()), true, file.entry());
        }
        require(
                file.state() == OriginalState.OPEN
                        && Instant.now().isBefore(file.expires().toInstant()));
        int next = views.prefix(id);
        require(next >= 0);
        return new Progress(next, false, file.entry());
    }
}
