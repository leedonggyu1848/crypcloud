package io.crypcloud.transfer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.library.FolderTrash;
import io.crypcloud.library.Library;
import io.crypcloud.library.Library.Revision;
import io.crypcloud.storage.ObjectStore;
import io.crypcloud.vault.Mode;
import java.time.Instant;
import java.util.List;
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
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class HistoryTest {
    @Autowired Library library;
    @Autowired FolderTrash folders;
    @Autowired Transfers transfers;
    @Autowired Cleanup cleanup;
    @Autowired ContentReader reader;
    @Autowired JdbcTemplate db;
    @MockitoSpyBean ObjectStore store;

    private Library.Item publish(UUID folder, Library.Item prior, Mode mode) {
        var t =
                transfers.begin(
                        new Begin(
                                folder,
                                prior == null ? null : prior.id(),
                                prior == null ? 0 : prior.revision(),
                                mode,
                                mode == Mode.PLAIN ? "plain" : "sealed",
                                "image/jpeg",
                                1L));
        byte[] bytes = mode == Mode.PLAIN ? new byte[] {42} : new byte[17];
        transfers.upload(t.id(), 0, bytes, Part.digest(bytes));
        transfers.commit(t.id(), t.id().toString());
        return library.browse().files().stream()
                .filter(i -> i.id().equals(t.entryId()))
                .findFirst()
                .orElseThrow();
    }

    @Test
    @WithMockUser("restore-two")
    void restoreOnlyOnceAndPreserveIdentity() throws Exception {
        library.registerKey("check");
        var a = publish(null, null, Mode.ENCRYPTED);
        var b = publish(null, a, Mode.PLAIN);
        var history = transfers.versions(a.id());
        assertThat(history).hasSize(1);
        assertThat(history.getFirst().id()).isEqualTo(a.version());
        assertThat(history.getFirst().expires()).isAfter(Instant.now());
        var wins = new AtomicInteger();
        Runnable restore =
                () -> {
                    try {
                        transfers.restoreVersion(a.id(), b.revision(), a.version());
                        wins.incrementAndGet();
                    } catch (ResponseStatusException conflict) {
                        assertThat(conflict.getStatusCode().value()).isEqualTo(409);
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
        assertThat(restored.name()).isEqualTo("sealed");
        assertThat(reader.read(a.version(), 0)).hasSize(17);
        assertThat(reader.describe(a.version()).manifest()).isEqualTo(a.version().toString());
        assertThatThrownBy(() -> reader.describe(b.version()))
                .isInstanceOf(ResponseStatusException.class);
        transfers.restoreVersion(a.id(), restored.revision(), b.version());
        assertThat(reader.read(b.version(), 0)).containsExactly(42);
        assertThat(library.browse().used()).isEqualTo(18);
        db.update("update original set expires=current_timestamp where id=?", a.version());
        assertThat(transfers.versions(a.id())).isEmpty();
        assertThatThrownBy(
                        () ->
                                transfers.restoreVersion(
                                        a.id(), restored.revision() + 1, a.version()))
                .isInstanceOf(ResponseStatusException.class);
        cleanup.sweepOwner("restore-two");
        assertThat(library.browse().used()).isOne();
    }

    @Test
    @WithMockUser("history-derivatives")
    void keepMetadataAndOnlyTheRestoredThumbnail() {
        var folder = library.saveFolder(null, null, "destination", 0);
        var a = publish(null, null, Mode.PLAIN);
        byte[] cover = "RIFF0000WEBP1".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        transfers.thumbnail(a.version(), cover, Part.digest(cover));
        var playback = transfers.beginPlayback(a.version(), 2);
        for (int i = 0; i < 2; i++) transfers.upload(playback.id(), i, cover, Part.digest(cover));
        transfers.commit(playback.id(), "playlist");
        var b = publish(null, a, Mode.PLAIN);
        assertThat(b.thumbnail()).isFalse();
        assertThatThrownBy(() -> reader.read(a.version(), -1))
                .isInstanceOf(ResponseStatusException.class);
        library.change(b.id(), b.revision(), folder.id(), "renamed");
        library.favorite(b.id(), b.revision() + 1, true);
        assertThatThrownBy(() -> transfers.restoreVersion(a.id(), b.revision(), a.version()))
                .isInstanceOf(ResponseStatusException.class);
        transfers.restoreVersion(a.id(), b.revision() + 2, a.version());
        var item = library.browse().files().getFirst();
        assertThat(item.name()).isEqualTo("renamed");
        assertThat(item.favorite()).isTrue();
        assertThat(item.folderId()).isEqualTo(folder.id());
        assertThat(item.playback()).isNull();
        assertThatThrownBy(() -> reader.describe(playback.id()))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(reader.read(a.version(), -1)).isEqualTo(cover);
        assertThat(transfers.versions(item.id()))
                .extracting(Transfers.Version::id)
                .containsExactly(b.version());
    }

    @Test
    @WithMockUser("move-many")
    void onlyCurrentFilesMove() {
        var folder = library.saveFolder(null, null, "folder", 0);
        var a = publish(null, null, Mode.PLAIN);
        var b = publish(null, null, Mode.PLAIN);
        library.favorite(b.id(), b.revision(), true);
        var batch = List.of(new Revision(a.id(), a.revision()), new Revision(b.id(), b.revision()));
        assertThat(library.moveFiles(folder.id(), batch)).containsExactly(b.id());
        assertThat(library.browse(folder.id(), false, null, null).files()).hasSize(1);
        assertThat(library.moveFiles(null, List.of(new Revision(a.id(), a.revision() + 1))))
                .isEmpty();
        folders.trash(folder.id(), folder.revision());
        assertThatThrownBy(() -> library.moveFiles(folder.id(), batch))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    @WithMockUser("purge-tree")
    void retryAfterStorageFailure() {
        var root = library.saveFolder(null, null, "root", 0);
        var child = library.saveFolder(null, root.id(), "child", 0);
        var file = publish(child.id(), null, Mode.PLAIN);
        publish(child.id(), file, Mode.PLAIN);
        folders.trash(root.id(), root.revision());
        var roots = List.of(new Revision(root.id(), root.revision() + 1));
        org.mockito.Mockito.doCallRealMethod()
                .doThrow(new IllegalStateException("offline"))
                .doCallRealMethod()
                .when(store)
                .deleteBatch(org.mockito.ArgumentMatchers.anyList());
        assertThatThrownBy(() -> cleanup.purge(List.of(), roots))
                .isInstanceOf(IllegalStateException.class);
        assertThat(library.browse().folders()).isEmpty();
        assertThat(library.browse().used()).isOne();
        cleanup.sweepOwner("purge-tree");
        cleanup.sweepOwner("purge-tree");
        assertThat(library.browse().used()).isZero();
    }

    @Test
    @WithMockUser("purge-file")
    void restoredSelectionIsSafe() {
        var file = publish(null, null, Mode.PLAIN);
        library.trash(file.id(), file.revision(), false);
        library.trash(file.id(), file.revision() + 1, true);
        var stale = List.of(new Revision(file.id(), file.revision() + 1));
        assertThatThrownBy(() -> cleanup.purge(stale, List.of()))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(reader.read(file.version(), 0)).containsExactly(42);
        library.trash(file.id(), file.revision() + 2, false);
        assertThatThrownBy(() -> transfers.versions(file.id()))
                .isInstanceOf(ResponseStatusException.class);
        cleanup.purge(List.of(new Revision(file.id(), file.revision() + 3)), List.of());
        assertThat(library.browse().used()).isZero();
    }
}
