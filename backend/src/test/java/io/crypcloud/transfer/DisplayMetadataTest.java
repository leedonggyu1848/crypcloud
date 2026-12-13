package io.crypcloud.transfer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.concurrent.DelegatingSecurityContextRunnable;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class DisplayMetadataTest {
    @Autowired Library library;
    @Autowired Transfers transfers;
    @Autowired Parts parts;
    @Autowired ContentReader reader;

    private Library.Item current() {
        return library.browse().files().getFirst();
    }

    private Library.Item publish(Library.Item prior) {
        var t =
                transfers.begin(
                        new Begin(
                                null,
                                prior == null ? null : prior.id(),
                                prior == null ? 0 : prior.revision(),
                                Mode.PLAIN,
                                "upload",
                                "video/mp4",
                                1L));
        byte[] bytes = {42};
        transfers.upload(t.id(), 0, bytes, Part.digest(bytes));
        transfers.commit(t.id(), "manifest");
        return current();
    }

    private void rename(Library.Item item, String name) {
        library.change(
                item.id(), item.revision(), null, name, item.metadataId(), item.metadataRevision());
    }

    @Test
    @WithMockUser("display-playback")
    void renameKeepsAllObjectsAndSameModeVersionsKeepDisplay() {
        var file = publish(null);
        var copy = transfers.beginPlayback(file.version(), 2);
        byte[] segment = {12};
        for (int i = 0; i < 2; i++) transfers.upload(copy.id(), i, segment, Part.digest(segment));
        transfers.commit(copy.id(), "playlist");
        var original = parts.findByOriginalIdAndOrdinal(file.version(), 0).orElseThrow().id;
        var playback = parts.findByOriginalIdAndOrdinal(copy.id(), 1).orElseThrow().id;
        var before = current();
        assertThatThrownBy(
                        () ->
                                library.change(
                                        file.id(),
                                        before.revision(),
                                        null,
                                        "bad",
                                        UUID.randomUUID(),
                                        before.metadataRevision()))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(
                        () ->
                                library.change(
                                        file.id(),
                                        before.revision(),
                                        null,
                                        "bad",
                                        before.metadataId(),
                                        0))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(current()).isEqualTo(before);
        rename(before, "screen");
        var label = current();
        assertThat(label.metadataId()).isNotNull().isNotEqualTo(before.metadataId());
        assertThat(label.metadataRevision()).isEqualTo(2);
        assertThat(label.version()).isEqualTo(file.version());
        assertThat(label.playback()).isEqualTo(copy.id());
        assertThat(parts.findByOriginalIdAndOrdinal(file.version(), 0).orElseThrow().id)
                .isEqualTo(original);
        assertThat(parts.findByOriginalIdAndOrdinal(copy.id(), 1).orElseThrow().id)
                .isEqualTo(playback);
        assertThat(reader.read(file.version(), 0)).containsExactly(42);
        assertThat(reader.read(copy.id(), 1)).isEqualTo(segment);
        assertThat(reader.describe(copy.id()).manifest()).isEqualTo("playlist");
        var next = publish(label);
        assertThat(next.name()).isEqualTo("screen");
        assertThat(next.metadataId()).isEqualTo(label.metadataId());
        transfers.restoreVersion(next.id(), next.revision(), file.version());
        assertThat(current().metadataId()).isEqualTo(label.metadataId());
        assertThat(current().metadataRevision()).isEqualTo(2);
        assertThat(current().name()).isEqualTo("screen");
    }

    @Test
    @WithMockUser("display-race")
    void renameAndRestoreHaveOnlyOneWinner() throws Exception {
        var old = publish(null);
        var file = publish(old);
        var wins = new AtomicInteger();
        Runnable rename = () -> rename(file, "latest");
        Runnable restore =
                () -> transfers.restoreVersion(file.id(), file.revision(), old.version());
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(contender(rename, wins));
            var second = pool.submit(contender(restore, wins));
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
        }
        assertThat(wins.get()).isOne();
        var after = current();
        assertThat(after.revision()).isEqualTo(file.revision() + 1);
        boolean restored = old.version().equals(after.version());
        assertThat(after.name()).isEqualTo(restored ? file.name() : "latest");
        assertThat(after.metadataRevision()).isEqualTo(restored ? 1 : 2);
        assertThat(after.metadataId().equals(file.metadataId())).isEqualTo(restored);
    }

    private Runnable contender(Runnable action, AtomicInteger wins) {
        return new DelegatingSecurityContextRunnable(
                () -> {
                    try {
                        action.run();
                        wins.incrementAndGet();
                    } catch (ResponseStatusException conflict) {
                        assertThat(conflict.getStatusCode().value()).isEqualTo(409);
                    }
                });
    }
}
