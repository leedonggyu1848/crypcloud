package io.crypcloud.transfer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.library.FileEdits;
import io.crypcloud.library.FileTrash;
import io.crypcloud.library.FolderEdits;
import io.crypcloud.library.FolderTrash;
import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.Vaults;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class LifecycleTest {
    @Autowired Library library;
    @Autowired FileTrash fileTrash;
    @Autowired FileEdits fileEdits;
    @Autowired FolderEdits folderEdits;
    @Autowired Vaults vaults;
    @Autowired Transfers transfers;
    @Autowired PlaybackCopies copies;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired ContentReader reader;
    @Autowired CleanupSchedule scheduler;
    @Autowired FolderTrash trash;
    @Autowired JdbcTemplate db;

    private long published(String owner) {
        return java.util.Objects.requireNonNull(
                db.queryForObject(
                        "select coalesce(sum(uploads),0) from usage_day where owner_id=?",
                        Long.class,
                        owner));
    }

    private boolean exists(UUID id) {
        return Boolean.TRUE.equals(
                db.queryForObject(
                        "select exists(select 1 from entry where id = ?)", Boolean.class, id));
    }

    private Ticket start(UUID folder, long size) {
        return transfers.begin(new Begin(folder, null, 0, Mode.PLAIN, "photo", "image/jpeg", size));
    }

    @Test
    void uploadExpiresExactlyOneDayAfterLastPart() {
        var now = Instant.parse("2026-01-01T00:00:00Z");
        var version = Original.start("owner", UUID.randomUUID(), Mode.PLAIN, now);
        var tomorrow = now.plus(Duration.ofDays(1));
        assertThat(version.openAt(tomorrow.minusMillis(1))).isTrue();
        assertThat(version.openAt(tomorrow)).isFalse();
        version.renew(now.plusSeconds(5));
        assertThat(version.openAt(tomorrow)).isTrue();
        assertThat(version.openAt(tomorrow.plusSeconds(5))).isFalse();
    }

    @Test
    @WithMockUser("retry")
    void repeatedCommitPreservesTheOriginalAndPlaybackCopy() {
        var id = start(null, 0).id();
        publication.commit(id, "source");
        var copy = copies.beginPlayback(id, 2).id();
        byte[] bytes = {42};
        for (int index = 0; index < 2; index++) {
            writer.upload(copy, index, bytes, Part.digest(bytes));
        }
        publication.commit(copy, "playback");
        publication.commit(id, "source");
        publication.commit(copy, "playback");
        assertThatThrownBy(() -> publication.commit(copy, "different"))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(published("retry")).isOne();
        assertThat(reader.describe(copy).manifest()).isEqualTo("playback");
        assertThat(transfers.progress(id).published()).isTrue();
        assertThatThrownBy(() -> transfers.cancel(id)).isInstanceOf(ResponseStatusException.class);
    }

    @Test
    @WithMockUser("stale-replacement")
    void editingDuringReplacementKeepsTheCurrentVersion() {
        var first = start(null, 0);
        publication.commit(first.id(), "initial");
        var original = library.browse().files().getFirst();
        var replacement =
                transfers.begin(
                        new Begin(
                                null,
                                original.id(),
                                original.revision(),
                                Mode.PLAIN,
                                "replacement",
                                "image/jpeg",
                                1L));
        byte[] bytes = {17};
        writer.upload(replacement.id(), 0, bytes, Part.digest(bytes));
        assertThat(library.browse().used()).isOne();

        fileEdits.change(
                original.id(),
                original.revision(),
                null,
                "renamed",
                original.metadataId(),
                original.metadataRevision());
        assertThatThrownBy(() -> publication.commit(replacement.id(), "stale"))
                .isInstanceOf(ResponseStatusException.class);
        var current = library.browse().files().getFirst();
        assertThat(current.name()).isEqualTo("renamed");
        assertThat(current.version()).isEqualTo(first.id());
        assertThat(reader.describe(first.id()).manifest()).isEqualTo("initial");
        assertThatThrownBy(() -> transfers.progress(replacement.id()))
                .isInstanceOf(ResponseStatusException.class);
        scheduler.sweep();
        assertThat(library.browse().used()).isZero();
        assertThat(library.browse().files().getFirst()).isEqualTo(current);
        assertThat(current.metadataRevision()).isEqualTo(2);
    }

    @Test
    @WithMockUser("cancel")
    void cancellationReleasesCapacityOnlyOnceAfterCollection() {
        long limit = library.browse().limit();
        var ticket = start(null, limit);
        assertThatThrownBy(() -> start(null, 1)).isInstanceOf(ResponseStatusException.class);
        assertThat(transfers.progress(ticket.id()))
                .isEqualTo(new Transfers.Progress(0, false, ticket.entryId()));
        byte[] block = new byte[Original.CHUNK];
        writer.upload(ticket.id(), 0, block, Part.digest(block));
        assertThat(transfers.progress(ticket.id()).completed()).isOne();
        transfers.cancel(ticket.id());
        assertThatThrownBy(() -> transfers.progress(ticket.id()))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(library.browse().used()).isEqualTo(limit);
        scheduler.sweep();
        assertThat(library.browse().used()).isZero();
        scheduler.sweep();
        assertThat(library.browse().used()).isZero();
        assertThat(exists(ticket.entryId())).isFalse();
    }

    @Test
    @WithMockUser("lifecycle")
    void moveFavoriteAndRestoreRejectStaleRevisions() {
        var directory = folderEdits.saveFolder(null, null, " docs ", 0);
        var renamed = folderEdits.saveFolder(directory.id(), null, "Archive", directory.revision());
        assertThat(renamed.name()).isEqualTo("Archive");
        var ticket = start(null, 0);
        var id = ticket.entryId();
        publication.commit(ticket.id(), "manifest");
        assertThat(transfers.progress(ticket.id()).published()).isTrue();
        long revision = library.browse().files().getFirst().revision();
        fileEdits.change(
                id,
                revision,
                directory.id(),
                "new.jpg",
                library.browse().files().getFirst().metadataId(),
                1);
        assertThatThrownBy(() -> fileEdits.favorite(id, revision, true))
                .isInstanceOf(ResponseStatusException.class);
        fileEdits.favorite(id, revision + 1, true);
        var changed = library.browse().files().getFirst();
        assertThat(changed.name()).isEqualTo("new.jpg");
        assertThat(changed.favorite()).isTrue();
        fileTrash.trash(id, changed.revision(), false);
        assertThatThrownBy(() -> reader.describe(ticket.id()))
                .isInstanceOf(ResponseStatusException.class);
        fileTrash.trash(id, changed.revision() + 1, true);
        assertThat(published("lifecycle")).isOne();
        assertThat(reader.describe(ticket.id()).manifest()).isEqualTo("manifest");
    }

    @Test
    @WithMockUser("cleanup")
    void expiredTreeDeletesMetadataAndObjects() {
        var dir = folderEdits.saveFolder(null, null, "old", 0);
        var file = start(dir.id(), 1);
        assertThatThrownBy(() -> trash.trash(dir.id(), 0))
                .isInstanceOf(ResponseStatusException.class);
        byte[] data = {42};
        writer.upload(file.id(), 0, data, Part.digest(data));
        publication.commit(file.id(), "ok");
        trash.trash(dir.id(), 0);
        assertThat(library.browse().files()).isEmpty();
        var expired = Instant.now().minus(Duration.ofDays(31));
        db.update("update entry set trashed=? where id=?", expired, file.entryId());
        db.update("update folder set trashed=? where id=?", expired, dir.id());
        scheduler.sweep();
        assertThat(library.browse().used()).isZero();
        scheduler.sweep();
        assertThat(library.browse().folders()).isEmpty();
        assertThat(library.browse().used()).isZero();
        assertThat(published("cleanup")).isOne();
        assertThat(exists(file.entryId())).isFalse();
    }

    @Test
    @WithMockUser("integrity")
    void encryptedPartsIncludeTagAndRejectCorruption() {
        var begin = new Begin(null, null, 0, Mode.ENCRYPTED, null, "image/jpeg", 1L);
        assertThatThrownBy(() -> transfers.begin(begin))
                .isInstanceOf(ResponseStatusException.class);
        vaults.registerKey("check");
        assertThatThrownBy(() -> vaults.registerKey("replacement"))
                .isInstanceOf(ResponseStatusException.class);
        var id = transfers.begin(begin).id();
        byte[] data = new byte[17];
        assertThatThrownBy(() -> writer.upload(id, 0, data, "wrong"))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> writer.upload(id, 1, data, Part.digest(data)))
                .isInstanceOf(ResponseStatusException.class);
        writer.upload(id, 0, data, Part.digest(data));
        publication.commit(id, "manifest", HistoryTest.sealed(id));
        assertThat(reader.read(id, 0)).isEqualTo(data);
        assertThat(library.browse().used()).isEqualTo(17);
        assertThatThrownBy(() -> publication.commit(id, "different"))
                .isInstanceOf(ResponseStatusException.class);
    }
}
