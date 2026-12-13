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
import io.crypcloud.transfer.persistence.Parts;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.transfer.query.TransferQueries;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.concurrent.DelegatingSecurityContextRunnable;
import org.springframework.security.test.context.support.WithMockUser;

@SpringBootTest
@AutoConfigureMockMvc
class HistoryTest {
    @Autowired Library library;
    @Autowired FileTrash fileTrash;
    @Autowired ChangeFile change;
    @Autowired SetFavorite favorite;

    @Autowired FolderEdits folderEdits;
    @Autowired Vaults vaults;
    @Autowired FolderTrash folders;
    @Autowired Transfers transfers;
    @Autowired TransferQueries queries;
    @Autowired PlaybackCopies copies;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired VersionHistory historyService;
    @Autowired Cleanup cleanup;
    @Autowired ContentReader reader;
    @Autowired JdbcTemplate db;
    @Autowired Parts parts;

    static String sealed(UUID id) {
        return "u1." + id + "." + "A".repeat(43) + "=." + "B".repeat(16) + "." + "C".repeat(24);
    }

    private Library.Item publish(UUID folder, Library.Item prior, Mode mode) {
        var t =
                transfers.begin(
                        new Begin(
                                folder,
                                prior == null ? null : prior.id(),
                                prior == null ? 0 : prior.revision(),
                                mode,
                                mode == Mode.PLAIN ? "plain" : null,
                                "image/jpeg",
                                1L));
        byte[] bytes = mode == Mode.PLAIN ? new byte[] {42} : new byte[17];
        writer.upload(t.id(), 0, bytes, ContentRules.digest(bytes));
        publication.commit(t.id(), t.id().toString(), mode == Mode.PLAIN ? null : sealed(t.id()));
        return library.browse().files().stream()
                .filter(i -> i.id().equals(t.entryId()))
                .findFirst()
                .orElseThrow();
    }

    private void verifyTransition(Library.Item a, Library.Item b, Library.Item restored) {
        assertThat(restored.name()).isEqualTo(sealed(a.version()));
        assertThat(restored.metadataRevision()).isEqualTo(b.metadataRevision() + 1);
        assertThat(restored.metadataId()).isNotEqualTo(a.metadataId()).isNotEqualTo(b.metadataId());
        assertThatThrownBy(
                        () ->
                                change.execute(
                                        restored.id(),
                                        restored.revision(),
                                        null,
                                        "unsealed",
                                        restored.metadataId(),
                                        restored.metadataRevision()))
                .isInstanceOf(Failure.class);
        assertThat(library.browse().files().getFirst()).isEqualTo(restored);
    }

    @Test
    @WithMockUser("replace-during-transcode")
    void replacingVideoRejectsBothNewFragmentsAndStalePublication() {
        vaults.registerKey("check");
        var source = publish(null, null, Mode.ENCRYPTED);
        var copy = copies.beginPlayback(source.version(), 2).id();
        byte[] bytes = {42};
        writer.upload(copy, 0, bytes, ContentRules.digest(bytes));
        writer.upload(copy, 1, bytes, ContentRules.digest(bytes));
        var current = publish(null, source, Mode.ENCRYPTED);
        assertThatThrownBy(() -> writer.upload(copy, 1, bytes, ContentRules.digest(bytes)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> publication.commit(copy, "stale")).isInstanceOf(Failure.class);
        transfers.cancel(copy);
        assertThat(library.browse().files().getFirst()).isEqualTo(current);
        assertThat(current.playback()).isNull();
    }

    @Test
    @WithMockUser("restore-two")
    void restoreOnlyOnceAndPreserveIdentity() throws Exception {
        vaults.registerKey("check");
        var expired = publish(null, null, Mode.PLAIN);
        var a = publish(null, expired, Mode.ENCRYPTED);
        var part = parts.findByOriginalIdAndOrdinal(a.version(), 0).orElseThrow().id();
        db.update("update original set expires=current_timestamp where id=?", expired.version());
        var b = publish(null, a, Mode.PLAIN);
        db.update("update vault set quota=19 where owner_id=?", "restore-two");
        assertThat(library.browse().used()).isEqualTo(19);
        var history = queries.versions(a.id());
        assertThat(history).hasSize(1);
        assertThat(history.getFirst().id()).isEqualTo(a.version());
        assertThat(history.getFirst().expires()).isAfter(Instant.now());
        assertThat(history.getFirst().replaced().plus(java.time.Duration.ofDays(1)))
                .isEqualTo(history.getFirst().expires());
        var wins = new AtomicInteger();
        Runnable restore =
                () -> {
                    try {
                        historyService.restoreVersion(a.id(), b.revision(), a.version());
                        wins.incrementAndGet();
                    } catch (Failure conflict) {
                        assertThat(conflict.reason()).isEqualTo(Failure.Reason.CONFLICT);
                    }
                };
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(new DelegatingSecurityContextRunnable(restore));
            var second = pool.submit(new DelegatingSecurityContextRunnable(restore));
            var sweep = pool.submit(() -> cleanup.sweepOwner("restore-two"));
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
            sweep.get(5, TimeUnit.SECONDS);
        }
        assertThat(wins.get()).isOne();
        var restored = library.browse().files().getFirst();
        assertThat(restored.version()).isEqualTo(a.version());
        assertThat(parts.findByOriginalIdAndOrdinal(a.version(), 0).orElseThrow().id())
                .isEqualTo(part);
        assertThat(library.browse().used()).isEqualTo(18);
        assertThat(
                        db.queryForObject(
                                "select count(*) from original where entry_id=? and state='ACTIVE'",
                                Integer.class,
                                a.id()))
                .isOne();
        verifyTransition(a, b, restored);
        assertThat(reader.read(a.version(), 0)).isEqualTo(new byte[17]);
        assertThat(reader.describe(a.version()).manifest()).isEqualTo(a.version().toString());
        assertThatThrownBy(() -> reader.describe(b.version())).isInstanceOf(Failure.class);
        historyService.restoreVersion(a.id(), restored.revision(), b.version());
        assertThat(reader.read(b.version(), 0)).containsExactly(42);
        assertThat(library.browse().used()).isEqualTo(18);
        db.update("update original set expires=current_timestamp where id=?", a.version());
        assertThat(queries.versions(a.id())).isEmpty();
        assertThatThrownBy(
                        () ->
                                historyService.restoreVersion(
                                        a.id(), restored.revision() + 1, a.version()))
                .isInstanceOf(Failure.class);
        cleanup.sweepOwner("restore-two");
        assertThat(library.browse().used()).isOne();
    }

    @Test
    @WithMockUser("history-derivatives")
    void keepMetadataAndOnlyTheRestoredThumbnail() {
        var folder = folderEdits.saveFolder(null, null, "destination", 0);
        var a = publish(null, null, Mode.PLAIN);
        byte[] cover = "RIFF0000WEBP1".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        writer.thumbnail(a.version(), cover, ContentRules.digest(cover));
        var incomplete = copies.beginPlayback(a.version(), 2);
        for (int i = 0; i < 2; i++)
            writer.upload(incomplete.id(), i, cover, ContentRules.digest(cover));
        var playback = copies.beginPlayback(a.version(), 2);
        for (int i = 0; i < 2; i++)
            writer.upload(playback.id(), i, cover, ContentRules.digest(cover));
        publication.commit(playback.id(), "playlist");
        var b = publish(null, a, Mode.PLAIN);
        assertThat(b.thumbnail()).isFalse();
        assertThatThrownBy(() -> reader.read(a.version(), -1)).isInstanceOf(Failure.class);
        change.execute(
                b.id(), b.revision(), folder.id(), "renamed", b.metadataId(), b.metadataRevision());
        favorite.execute(b.id(), b.revision() + 1, true);
        assertThatThrownBy(() -> historyService.restoreVersion(a.id(), b.revision(), a.version()))
                .isInstanceOf(Failure.class);
        historyService.restoreVersion(a.id(), b.revision() + 2, a.version());
        var item = library.browse().files().getFirst();
        assertThat(item.name()).isEqualTo("renamed");
        assertThat(item.favorite()).isTrue();
        assertThat(item.folderId()).isEqualTo(folder.id());
        assertThat(item.playback()).isNull();
        assertThatThrownBy(() -> publication.commit(incomplete.id(), "stale"))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> reader.describe(playback.id())).isInstanceOf(Failure.class);
        assertThat(reader.read(a.version(), -1)).isEqualTo(cover);
        assertThat(queries.versions(item.id()))
                .extracting(TransferQueries.Version::id)
                .containsExactly(b.version());
    }

    @Test
    @WithMockUser("history-trash")
    void rejectWrongEntryTrashAndRetriesEvenAfterAnotherRestore() {
        var a = publish(null, null, Mode.PLAIN);
        var b = publish(null, a, Mode.PLAIN);
        var other = publish(null, null, Mode.PLAIN);
        assertThatThrownBy(
                        () ->
                                historyService.restoreVersion(
                                        other.id(), other.revision(), a.version()))
                .isInstanceOf(Failure.class);
        fileTrash.trash(a.id(), b.revision(), false);
        assertThatThrownBy(() -> queries.versions(a.id())).isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () -> historyService.restoreVersion(a.id(), b.revision() + 1, a.version()))
                .isInstanceOf(Failure.class);
        fileTrash.trash(a.id(), b.revision() + 1, true);
        long revision = b.revision() + 2;
        historyService.restoreVersion(a.id(), revision, a.version());
        historyService.restoreVersion(a.id(), revision + 1, b.version());
        assertThatThrownBy(() -> historyService.restoreVersion(a.id(), revision, a.version()))
                .isInstanceOf(Failure.class);
        assertThat(reader.read(b.version(), 0)).containsExactly(42);
        assertThat(library.browse().used()).isEqualTo(3);
    }

    @Test
    @WithMockUser("history-cover")
    void plainThumbnailIsHiddenDuringEncryptedActivation() {
        vaults.registerKey("check");
        var a = publish(null, null, Mode.PLAIN);
        byte[] cover = "RIFF0000WEBP1".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        writer.thumbnail(a.version(), cover, ContentRules.digest(cover));
        var b = publish(null, a, Mode.ENCRYPTED);
        historyService.restoreVersion(a.id(), b.revision(), a.version());
        assertThat(reader.read(a.version(), -1)).isEqualTo(cover);
        historyService.restoreVersion(a.id(), b.revision() + 1, b.version());
        var item = library.browse().files().getFirst();
        assertThat(item.name()).isEqualTo(sealed(b.version()));
        assertThat(item.thumbnail()).isFalse();
        assertThatThrownBy(() -> reader.read(a.version(), -1)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> writer.thumbnail(b.version(), cover, ContentRules.digest(cover)))
                .isInstanceOf(Failure.class);
    }

    @Test
    @WithMockUser("history-parent-trash")
    void restoreRequiresFreshRevisionAfterParentLeavesTrash() {
        var parent = folderEdits.saveFolder(null, null, "parent", 0);
        var child = folderEdits.saveFolder(null, parent.id(), "child", 0);
        var first = publish(child.id(), null, Mode.PLAIN);
        var current = publish(child.id(), first, Mode.PLAIN);
        var id = current.id();
        folders.trash(parent.id(), parent.revision());
        assertThatThrownBy(() -> queries.versions(id)).isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () ->
                                historyService.restoreVersion(
                                        id, current.revision() + 1, first.version()))
                .isInstanceOf(Failure.class);
        folders.restore(parent.id(), parent.revision() + 1);
        assertThatThrownBy(
                        () ->
                                historyService.restoreVersion(
                                        id, current.revision(), first.version()))
                .isInstanceOf(Failure.class);
        var refreshed = library.browse().files().getFirst();
        assertThat(refreshed.version()).isEqualTo(current.version());
        historyService.restoreVersion(id, refreshed.revision(), first.version());
        var restored = library.browse().files().getFirst();
        assertThat(restored.version()).isEqualTo(first.version());
        assertThat(restored.folderId()).isEqualTo(child.id());
    }
}
