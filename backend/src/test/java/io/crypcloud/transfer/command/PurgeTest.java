package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.folder.FolderEdits;
import io.crypcloud.library.command.trash.FileTrash;
import io.crypcloud.library.command.trash.FolderTrash;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.vault.Mode;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.concurrent.DelegatingSecurityContextRunnable;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@AutoConfigureMockMvc
class PurgeTest {
    @Autowired TransactionTemplate tx;
    @Autowired MockMvc mvc;
    @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
    @Autowired Library library;
    @Autowired FileTrash fileTrash;
    @Autowired FolderEdits folderEdits;
    @Autowired FolderTrash folders;
    @Autowired Transfers transfers;
    @Autowired PlaybackCopies copies;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired Cleanup cleanup;
    @Autowired ContentReader reader;
    @Autowired JdbcTemplate db;
    @MockitoSpyBean ObjectStore store;

    private Library.Item publish(UUID folder, Library.Item prior) {
        var t =
                transfers.begin(
                        new Begin(
                                folder,
                                prior == null ? null : prior.id(),
                                prior == null ? 0 : prior.revision(),
                                Mode.PLAIN,
                                "plain",
                                "image/jpeg",
                                1L));
        byte[] bytes = new byte[] {42};
        writer.upload(t.id(), 0, bytes, ContentRules.digest(bytes));
        publication.commit(t.id(), t.id().toString());
        return library.browse().files().stream()
                .filter(i -> i.id().equals(t.entryId()))
                .findFirst()
                .orElseThrow();
    }

    @Test
    @WithMockUser("media-events")
    void onlyVisibleMediaChangesRefreshTheParentFile() {
        var file = publish(null, null);
        var cover = "RIFF0000WEBP1".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        var clear = "delete from index_change where owner_id='media-events' and object_id=?";
        assertThat(db.update(clear, file.id())).isOne();
        writer.thumbnail(file.version(), cover, ContentRules.digest(cover));
        assertThat(db.update(clear, file.id())).isOne();
        var playback = copies.beginPlayback(file.version(), 2);
        for (int i = 0; i < 2; i++)
            writer.upload(playback.id(), i, cover, ContentRules.digest(cover));
        assertThat(db.update(clear, file.id())).isZero();
        publication.commit(playback.id(), "ready");
        assertThat(db.update(clear, file.id())).isOne();
        publication.commit(playback.id(), "ready");
        assertThat(db.update(clear, file.id())).isZero();
        copies.removePlayback(playback.id());
        assertThat(db.update(clear, file.id())).isOne();
    }

    @Test
    @WithMockUser("purge-tree")
    void retryAfterStorageFailure() throws Exception {
        var root = folderEdits.saveFolder(null, null, "root", 0);
        var child = folderEdits.saveFolder(null, root.id(), "child", 0);
        var file = publish(child.id(), null);
        publish(child.id(), file);
        publish(child.id(), null);
        publish(child.id(), null);
        folders.trash(root.id(), root.revision());
        org.mockito.Mockito.doThrow(new IllegalStateException("partial delete"))
                .doThrow(software.amazon.awssdk.core.exception.SdkClientException.create("offline"))
                .doThrow(new java.io.UncheckedIOException(new java.io.IOException("offline")))
                .doCallRealMethod()
                .when(store)
                .deleteBatch(org.mockito.ArgumentMatchers.anyList());
        var roots = List.of(new Revision(root.id(), root.revision() + 1));
        var body = json.writeValueAsBytes(new PurgeController.Purge(List.of(), roots));
        mvc.perform(
                        post("/api/trash/purge")
                                .with(csrf())
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isOk());
        assertThat(
                        db.queryForObject(
                                "select count(*) from folder where owner_id=?",
                                Integer.class,
                                "purge-tree"))
                .isZero();
        var usage = "select used_bytes from vault where owner_id=?";
        assertThat(db.queryForObject(usage, Long.class, "purge-tree")).isEqualTo(4);
        cleanup.sweepOwner("purge-tree");
        cleanup.sweepOwner("purge-tree");
        assertThat(db.queryForObject(usage, Long.class, "purge-tree")).isEqualTo(4);
        cleanup.sweepOwner("purge-tree");
        assertThat(db.queryForObject(usage, Long.class, "purge-tree")).isZero();
    }

    private void awaitVaultContention() {
        // Observe the blocked database session before releasing the restore transaction.
        var blocked =
                "select exists(select 1 from information_schema.sessions where blocker_id=session_id())";
        org.awaitility.Awaitility.await()
                .pollInSameThread()
                .pollDelay(java.time.Duration.ZERO)
                .pollInterval(java.time.Duration.ofMillis(10))
                .atMost(java.time.Duration.ofSeconds(2))
                .until(() -> Boolean.TRUE.equals(db.queryForObject(blocked, Boolean.class)));
    }

    @Test
    @WithMockUser("purge-contention")
    void purgeWaitsForRestoreThenRejectsStaleSelection() throws Exception {
        var file = publish(null, null);
        fileTrash.trash(file.id(), file.revision(), false);
        var ref = new Revision(file.id(), file.revision() + 1);
        Runnable purge =
                () ->
                        assertThatThrownBy(() -> cleanup.purge(List.of(ref), List.of()))
                                .isInstanceOfSatisfying(
                                        Failure.class,
                                        error ->
                                                assertThat(error.reason())
                                                        .isEqualTo(Failure.Reason.CONFLICT));
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var contender =
                    tx.execute(
                            status -> {
                                fileTrash.trash(ref.id(), ref.revision(), true);
                                var pending =
                                        pool.submit(new DelegatingSecurityContextRunnable(purge));
                                awaitVaultContention();
                                return pending;
                            });
            java.util.Objects.requireNonNull(contender).get(5, TimeUnit.SECONDS);
        }
        assertThat(reader.read(file.version(), 0)).containsExactly(42);
        assertThat(library.browse().used()).isOne();
    }

    @Test
    @WithMockUser("purge-file")
    void restoredSelectionIsSafe() {
        var file = publish(null, null);
        fileTrash.trash(file.id(), file.revision(), false);
        fileTrash.trash(file.id(), file.revision() + 1, true);
        var stale = List.of(new Revision(file.id(), file.revision() + 1));
        assertThatThrownBy(() -> cleanup.purge(stale, List.of())).isInstanceOf(Failure.class);
        assertThat(reader.read(file.version(), 0)).containsExactly(42);
        fileTrash.trash(file.id(), file.revision() + 2, false);
        assertThatThrownBy(() -> cleanup.purge(stale, List.of())).isInstanceOf(Failure.class);
        cleanup.purge(List.of(new Revision(file.id(), file.revision() + 3)), List.of());
        assertThat(library.browse().used()).isZero();
    }

    @Test
    @WithMockUser("purge-related")
    void onlyConfirmedRootsAndFilesAreRemoved() {
        var root = folderEdits.saveFolder(null, null, "folder", 0);
        var child = folderEdits.saveFolder(null, root.id(), "child", 0);
        var nested = publish(child.id(), null);
        var file = publish(null, null);
        var keep = publish(null, null);
        byte[] cover = "RIFF0000WEBP1".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        writer.thumbnail(nested.version(), cover, ContentRules.digest(cover));
        var playback = copies.beginPlayback(nested.version(), 2);
        for (int i = 0; i < 2; i++)
            writer.upload(playback.id(), i, cover, ContentRules.digest(cover));
        publication.commit(playback.id(), "playlist");
        folders.trash(root.id(), root.revision());
        fileTrash.trash(file.id(), file.revision(), false);
        fileTrash.trash(keep.id(), keep.revision(), false);
        var selected = List.of(new Revision(file.id(), file.revision() + 1));
        var roots = List.of(new Revision(root.id(), root.revision() + 1));
        assertThatThrownBy(
                        () ->
                                cleanup.purge(
                                        List.of(new Revision(nested.id(), nested.revision() + 1)),
                                        List.of()))
                .isInstanceOf(Failure.class);
        folders.restore(root.id(), root.revision() + 1);
        assertThatThrownBy(() -> cleanup.purge(selected, roots)).isInstanceOf(Failure.class);
        folders.trash(root.id(), root.revision() + 2);
        assertThatThrownBy(() -> cleanup.purge(selected, roots)).isInstanceOf(Failure.class);
        cleanup.purge(selected, List.of(new Revision(root.id(), root.revision() + 3)));
        assertThat(library.browse().used()).isOne();
        assertThat(library.browse().files())
                .extracting(Library.Item::id)
                .containsExactly(keep.id());
        assertThat(
                        db.queryForObject(
                                "select count(*) from entry where id in (?,?)",
                                Integer.class,
                                nested.id(),
                                file.id()))
                .isZero();
        assertThat(
                        db.queryForObject(
                                "select count(*) from part where original_id in (?,?,?)",
                                Integer.class,
                                nested.version(),
                                playback.id(),
                                file.version()))
                .isZero();
    }
}
