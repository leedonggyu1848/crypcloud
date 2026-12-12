package io.crypcloud.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class LifecycleTest {
    @Autowired Library library;
    @Autowired Transfers transfers;
    @Autowired ContentReader reader;
    @Autowired CleanupSchedule scheduler;
    @Autowired FolderTrash trash;
    @Autowired Entries entries;
    @Autowired Folders folders;

    private Transfers.Ticket start(UUID folder, long size) {
        return transfers.begin(new Begin(folder, null, 0, Mode.PLAIN, "photo", "image/jpeg", size));
    }

    @Test
    @WithMockUser("cancel")
    void cancellationReleasesCapacityOnlyOnceAfterCollection() {
        long limit = library.browse().limit();
        var ticket = start(null, limit);
        assertThatThrownBy(() -> start(null, 1)).isInstanceOf(ResponseStatusException.class);
        assertThat(transfers.progress(ticket.id())).isEqualTo(new Transfers.Progress(0, false));
        byte[] block = new byte[Original.CHUNK];
        transfers.upload(ticket.id(), 0, block, Part.digest(block));
        assertThat(transfers.progress(ticket.id()).completed()).isOne();
        transfers.cancel(ticket.id());
        assertThatThrownBy(() -> transfers.progress(ticket.id()))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(library.browse().used()).isEqualTo(limit);
        scheduler.sweep();
        scheduler.sweep();
        assertThat(library.browse().used()).isZero();
        assertThat(entries.existsById(ticket.entryId())).isFalse();
    }

    @Test
    @WithMockUser("lifecycle")
    void moveFavoriteAndRestoreRejectStaleRevisions() {
        var directory = library.saveFolder(null, null, " docs ", 0);
        var renamed = library.saveFolder(directory.id(), null, "Archive", directory.revision());
        assertThat(renamed.name()).isEqualTo("Archive");
        var ticket = start(null, 0);
        var id = ticket.entryId();
        transfers.commit(ticket.id(), "manifest");
        assertThat(transfers.progress(ticket.id()).published()).isTrue();
        long revision = library.browse().files().getFirst().revision();
        library.change(id, revision, directory.id(), "new.jpg");
        assertThatThrownBy(() -> library.favorite(id, revision, true))
                .isInstanceOf(ResponseStatusException.class);
        library.favorite(id, revision + 1, true);
        var changed = library.browse().files().getFirst();
        assertThat(changed.name()).isEqualTo("new.jpg");
        assertThat(changed.favorite()).isTrue();
        library.trash(id, changed.revision(), false);
        assertThatThrownBy(() -> reader.describe(ticket.id()))
                .isInstanceOf(ResponseStatusException.class);
        library.trash(id, changed.revision() + 1, true);
        assertThat(reader.describe(ticket.id()).manifest()).isEqualTo("manifest");
    }

    @Test
    @WithMockUser("cleanup")
    void expiredTreeDeletesMetadataAndObjects() {
        var dir = library.saveFolder(null, null, "old", 0);
        var file = start(dir.id(), 1);
        assertThatThrownBy(() -> trash.trash(dir.id(), 0))
                .isInstanceOf(ResponseStatusException.class);
        byte[] data = {42};
        transfers.upload(file.id(), 0, data, Part.digest(data));
        transfers.commit(file.id(), "ok");
        trash.trash(dir.id(), 0);
        assertThat(library.browse().files()).isEmpty();
        var parent = folders.findById(dir.id()).orElseThrow();
        var entry = entries.findById(file.entryId()).orElseThrow();
        var expired = Instant.now().minus(Duration.ofDays(31));
        entry.trashed = expired;
        parent.trashed = expired;
        entries.save(entry);
        folders.save(parent);
        scheduler.sweep();
        scheduler.sweep();
        assertThat(library.browse().folders()).isEmpty();
        assertThat(library.browse().used()).isZero();
        assertThat(entries.existsById(file.entryId())).isFalse();
    }

    @Test
    @WithMockUser("integrity")
    void encryptedPartsIncludeTagAndRejectCorruption() {
        var begin = new Begin(null, null, 0, Mode.ENCRYPTED, "opaque", "image/jpeg", 1L);
        assertThatThrownBy(() -> transfers.begin(begin))
                .isInstanceOf(ResponseStatusException.class);
        library.registerKey("check");
        assertThatThrownBy(() -> library.registerKey("replacement"))
                .isInstanceOf(ResponseStatusException.class);
        var id = transfers.begin(begin).id();
        byte[] data = new byte[17];
        assertThatThrownBy(() -> transfers.upload(id, 0, data, "wrong"))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> transfers.upload(id, 1, data, Part.digest(data)))
                .isInstanceOf(ResponseStatusException.class);
        transfers.upload(id, 0, data, Part.digest(data));
        transfers.commit(id, "manifest");
        assertThat(reader.read(id, 0)).isEqualTo(data);
        assertThat(library.browse().used()).isEqualTo(17);
        assertThatThrownBy(() -> transfers.commit(id, "different"))
                .isInstanceOf(ResponseStatusException.class);
    }
}
