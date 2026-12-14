package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.command.file.ChangeFile;
import io.crypcloud.library.command.file.SetFavorite;
import io.crypcloud.library.command.folder.FolderEdits;
import io.crypcloud.library.command.trash.FileTrash;
import io.crypcloud.library.command.trash.FolderTrash;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.transfer.query.TransferQueries;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;

@SpringBootTest
@AutoConfigureMockMvc
class LifecycleTest {
    @Autowired Library library;
    @Autowired FileTrash fileTrash;
    @Autowired ChangeFile change;
    @Autowired SetFavorite favorite;

    @Autowired FolderEdits folderEdits;
    @Autowired Vaults vaults;
    @Autowired Transfers transfers;
    @Autowired TransferQueries queries;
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
            writer.upload(copy, index, bytes, ContentRules.digest(bytes));
        }
        publication.commit(copy, "playback");
        publication.commit(id, "source");
        publication.commit(copy, "playback");
        assertThatThrownBy(() -> publication.commit(copy, "different")).isInstanceOf(Failure.class);
        assertThat(published("retry")).isOne();
        assertThat(reader.describe(copy).manifest()).isEqualTo("playback");
        assertThat(queries.progress(id).published()).isTrue();
        assertThatThrownBy(() -> transfers.cancel(id)).isInstanceOf(Failure.class);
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
        writer.upload(replacement.id(), 0, bytes, ContentRules.digest(bytes));
        assertThat(library.browse().used()).isOne();

        change.execute(
                original.id(),
                original.revision(),
                null,
                "renamed",
                original.metadataId(),
                original.metadataRevision());
        assertThatThrownBy(() -> publication.commit(replacement.id(), "stale"))
                .isInstanceOf(Failure.class);
        var current = library.browse().files().getFirst();
        assertThat(current.name()).isEqualTo("renamed");
        assertThat(current.version()).isEqualTo(first.id());
        assertThat(reader.describe(first.id()).manifest()).isEqualTo("initial");
        assertThatThrownBy(() -> queries.progress(replacement.id())).isInstanceOf(Failure.class);
        scheduler.sweep();
        assertThat(library.browse().used()).isZero();
        assertThat(library.browse().files().getFirst()).isEqualTo(current);
        assertThat(current.metadataRevision()).isEqualTo(2);
    }

    @Test
    @WithMockUser("cancel")
    void cancellationReleasesCapacityOnlyOnceAfterCollection() {
        vaults.registerKey("registered");
        long limit = library.browse().limit();
        var ticket = start(null, limit);
        assertThatThrownBy(() -> start(null, 1)).isInstanceOf(Failure.class);
        assertThat(queries.progress(ticket.id()))
                .isEqualTo(new TransferQueries.Progress(0, false, ticket.entryId()));
        byte[] block = new byte[ContentRules.CHUNK];
        writer.upload(ticket.id(), 0, block, ContentRules.digest(block));
        assertThat(queries.progress(ticket.id()).completed()).isOne();
        transfers.cancel(ticket.id());
        assertThatThrownBy(() -> queries.progress(ticket.id())).isInstanceOf(Failure.class);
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
        assertThat(queries.progress(ticket.id()).published()).isTrue();
        long revision = library.browse().files().getFirst().revision();
        change.execute(
                id,
                revision,
                directory.id(),
                "new.jpg",
                library.browse().files().getFirst().metadataId(),
                1);
        assertThatThrownBy(() -> favorite.execute(id, revision, true)).isInstanceOf(Failure.class);
        favorite.execute(id, revision + 1, true);
        var changed = library.browse().files().getFirst();
        assertThat(changed.name()).isEqualTo("new.jpg");
        assertThat(changed.favorite()).isTrue();
        fileTrash.trash(id, changed.revision(), false);
        assertThatThrownBy(() -> reader.describe(ticket.id())).isInstanceOf(Failure.class);
        fileTrash.trash(id, changed.revision() + 1, true);
        assertThat(published("lifecycle")).isOne();
        assertThat(reader.describe(ticket.id()).manifest()).isEqualTo("manifest");
    }

    @Test
    @WithMockUser("cleanup")
    void expiredTreeDeletesMetadataAndObjects() {
        var dir = folderEdits.saveFolder(null, null, "old", 0);
        var file = start(dir.id(), 1);
        assertThatThrownBy(() -> trash.trash(dir.id(), 0)).isInstanceOf(Failure.class);
        byte[] data = {42};
        writer.upload(file.id(), 0, data, ContentRules.digest(data));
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
        assertThatThrownBy(() -> transfers.begin(begin)).isInstanceOf(Failure.class);
        vaults.registerKey("check");
        assertThatThrownBy(() -> vaults.registerKey("replacement")).isInstanceOf(Failure.class);
        var id = transfers.begin(begin).id();
        byte[] data = new byte[17];
        assertThatThrownBy(() -> writer.upload(id, 0, data, "wrong")).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> writer.upload(id, 1, data, ContentRules.digest(data)))
                .isInstanceOf(Failure.class);
        writer.upload(id, 0, data, ContentRules.digest(data));
        publication.commit(id, "manifest", HistoryTest.sealed(id));
        assertThat(reader.read(id, 0)).isEqualTo(data);
        assertThat(library.browse().used()).isEqualTo(17);
        assertThatThrownBy(() -> publication.commit(id, "different")).isInstanceOf(Failure.class);
    }

    @Test
    @WithMockUser("padded")
    void paddedOriginalReservesTheWholeBucketAndTag() {
        vaults.registerKey("check");
        var begin =
                new Begin(null, null, 0, Mode.ENCRYPTED, null, "application/octet-stream", 65536L);
        db.update("update vault set quota=65551 where owner_id='padded'");
        assertThatThrownBy(() -> transfers.begin(begin)).isInstanceOf(Failure.class);
        db.update("update vault set quota=65552 where owner_id='padded'");
        var id = transfers.begin(begin).id();
        byte[] shortPart = new byte[65551];
        assertThatThrownBy(() -> writer.upload(id, 0, shortPart, ContentRules.digest(shortPart)))
                .isInstanceOf(Failure.class);
        byte[] data = new byte[65552];
        writer.upload(id, 0, data, ContentRules.digest(data));
        var encoder = Base64.getEncoder();
        var salt = encoder.encodeToString(new byte[32]);
        var info = salt + "." + encoder.encodeToString(new byte[400]);
        var manifest = "m2." + info + "." + salt + "." + encoder.encodeToString(new byte[528]);
        var name =
                String.join(
                        ".",
                        "u2",
                        id.toString(),
                        salt,
                        encoder.encodeToString(new byte[12]),
                        encoder.encodeToString(new byte[1040]));
        assertThatThrownBy(() -> publication.commit(id, manifest, HistoryTest.sealed(id)))
                .isInstanceOf(Failure.class);
        publication.commit(id, manifest, name);
        var snapshot = library.browse();
        assertThat(snapshot.used()).isEqualTo(65552);
        var file = snapshot.files().getFirst();
        assertThat(file.sealedInfo()).isEqualTo(info);
        assertThat(file.size()).isEqualTo(65536);
        assertThat(file.mime()).isEqualTo("application/octet-stream");
        assertThat(reader.read(id, 0)).hasSize(65552);
    }
}
