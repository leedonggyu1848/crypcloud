package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.command.file.ChangeFile;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.persistence.Parts;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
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

@SpringBootTest
@AutoConfigureMockMvc
class DisplayMetadataTest {
    @Autowired Library library;
    @Autowired ChangeFile change;

    @Autowired Vaults vaults;
    @Autowired Transfers transfers;
    @Autowired PlaybackCopies copies;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired VersionHistory historyService;
    @Autowired Parts parts;
    @Autowired OriginalAccess originalAccess;
    @Autowired ContentReader reader;

    private Library.Item current() {
        return library.browse().files().getFirst();
    }

    private Library.Item publish(Library.Item prior) {
        return publish(prior, Mode.PLAIN);
    }

    private Library.Item publish(Library.Item prior, Mode mode) {
        var t =
                transfers.begin(
                        new Begin(
                                null,
                                prior == null ? null : prior.id(),
                                prior == null ? 0 : prior.revision(),
                                mode,
                                mode == Mode.PLAIN ? "upload" : null,
                                "video/mp4",
                                1L));
        byte[] bytes = mode == Mode.PLAIN ? new byte[] {42} : new byte[17];
        writer.upload(t.id(), 0, bytes, ContentRules.digest(bytes));
        publication.commit(
                t.id(), "manifest", mode == Mode.PLAIN ? null : HistoryTest.sealed(t.id()));
        return current();
    }

    private void rename(Library.Item item, String name) {
        change.execute(
                item.id(), item.revision(), null, name, item.metadataId(), item.metadataRevision());
    }

    @Test
    @WithMockUser("display-playback")
    void renameKeepsAllObjectsAndSameModeVersionsKeepDisplay() {
        var file = publish(null);
        var copy = copies.beginPlayback(file.version(), 2);
        byte[] segment = {12};
        for (int i = 0; i < 2; i++)
            writer.upload(copy.id(), i, segment, ContentRules.digest(segment));
        publication.commit(copy.id(), "playlist");
        var original = parts.findByOriginalIdAndOrdinal(file.version(), 0).orElseThrow().id();
        var playback = parts.findByOriginalIdAndOrdinal(copy.id(), 1).orElseThrow().id();
        var before = current();
        assertThatThrownBy(
                        () ->
                                change.execute(
                                        file.id(),
                                        before.revision(),
                                        null,
                                        "bad",
                                        UUID.randomUUID(),
                                        before.metadataRevision()))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () ->
                                change.execute(
                                        file.id(),
                                        before.revision(),
                                        null,
                                        "bad",
                                        before.metadataId(),
                                        0))
                .isInstanceOf(Failure.class);
        assertThat(current()).isEqualTo(before);
        rename(before, "screen");
        var label = current();
        assertThat(label.metadataId()).isNotNull().isNotEqualTo(before.metadataId());
        assertThat(label.metadataRevision()).isEqualTo(2);
        assertThat(label.version()).isEqualTo(file.version());
        assertThat(label.playback()).isEqualTo(copy.id());
        assertThat(parts.findByOriginalIdAndOrdinal(file.version(), 0).orElseThrow().id())
                .isEqualTo(original);
        assertThat(parts.findByOriginalIdAndOrdinal(copy.id(), 1).orElseThrow().id())
                .isEqualTo(playback);
        assertThat(reader.read(file.version(), 0)).containsExactly(42);
        assertThat(reader.read(copy.id(), 1)).isEqualTo(segment);
        assertThat(reader.describe(copy.id()).manifest()).isEqualTo("playlist");
        var next = publish(label);
        assertThat(next.name()).isEqualTo("screen");
        assertThat(next.metadataId()).isEqualTo(label.metadataId());
        historyService.restoreVersion(next.id(), next.revision(), file.version());
        assertThat(current().metadataId()).isEqualTo(label.metadataId());
        assertThat(current().metadataRevision()).isEqualTo(2);
        assertThat(current().name()).isEqualTo("screen");
    }

    @Test
    @WithMockUser("display-encrypted")
    void encryptedRenameChangesOnlyTheDisplayAndEntryRevisions() {
        vaults.registerKey("check");
        var file = publish(null, Mode.ENCRYPTED);
        var copy = copies.beginPlayback(file.version(), 2);
        for (int i = 0; i < 2; i++) {
            byte[] segment = {(byte) i, 12};
            writer.upload(copy.id(), i, segment, ContentRules.digest(segment));
        }
        publication.commit(copy.id(), "playlist");
        var before = current();
        var page = org.springframework.data.domain.PageRequest.of(0, 10);
        var originals = parts.batch(file.version(), page);
        var segments = parts.batch(copy.id(), page);
        var source = reader.describe(file.version());
        var playback = reader.describe(copy.id());
        var used = library.browse().used();
        String display = "d1." + "D".repeat(43) + "=." + "E".repeat(16) + "." + "F".repeat(24);

        rename(before, display);

        var after = current();
        assertThat(after.id()).isEqualTo(before.id());
        assertThat(after.name()).isEqualTo(display);
        assertThat(after.revision()).isEqualTo(before.revision() + 1);
        assertThat(after.metadataId()).isNotNull().isNotEqualTo(before.metadataId());
        assertThat(after.metadataRevision()).isEqualTo(before.metadataRevision() + 1);
        assertThat(after.version()).isEqualTo(file.version());
        assertThat(after.playback()).isEqualTo(copy.id());
        assertThat(originalAccess.owned(file.version()).name())
                .isEqualTo(HistoryTest.sealed(file.version()));
        assertThat(reader.describe(file.version())).isEqualTo(source);
        assertThat(reader.describe(copy.id())).isEqualTo(playback);
        assertThat(parts.batch(file.version(), page)).hasSize(1).isEqualTo(originals);
        assertThat(parts.batch(copy.id(), page)).hasSize(2).isEqualTo(segments);
        assertThat(reader.read(file.version(), 0)).isEqualTo(new byte[17]);
        assertThat(reader.read(copy.id(), 0)).containsExactly(0, 12);
        assertThat(reader.read(copy.id(), 1)).containsExactly(1, 12);
        assertThat(library.browse().used()).isEqualTo(used);
    }

    @Test
    @WithMockUser("display-replacement")
    void replacementAcrossProtectionModesPublishesTheDestinationUploadName() {
        vaults.registerKey("check");
        rename(publish(null), "custom");
        var plain = current();
        var encrypted = publish(plain, Mode.ENCRYPTED);
        assertThat(encrypted.id()).isEqualTo(plain.id());
        assertThat(encrypted.mode()).isEqualTo(Mode.ENCRYPTED);
        assertThat(encrypted.name()).isEqualTo(HistoryTest.sealed(encrypted.version()));
        assertThat(encrypted.metadataId()).isNotNull().isNotEqualTo(plain.metadataId());
        assertThat(encrypted.metadataRevision()).isEqualTo(plain.metadataRevision() + 1);

        var replacement = publish(encrypted);
        assertThat(replacement.id()).isEqualTo(plain.id());
        assertThat(replacement.mode()).isEqualTo(Mode.PLAIN);
        assertThat(replacement.name()).isEqualTo("upload");
        assertThat(replacement.metadataId()).isNotNull().isNotEqualTo(encrypted.metadataId());
        assertThat(replacement.metadataRevision()).isEqualTo(encrypted.metadataRevision() + 1);
    }

    @Test
    @WithMockUser("display-race")
    void renameAndRestoreHaveOnlyOneWinner() throws Exception {
        var old = publish(null);
        var file = publish(old);
        var wins = new AtomicInteger();
        Runnable rename = () -> rename(file, "latest");
        Runnable restore =
                () -> historyService.restoreVersion(file.id(), file.revision(), old.version());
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
                    } catch (Failure conflict) {
                        assertThat(conflict.reason()).isEqualTo(Failure.Reason.CONFLICT);
                    }
                });
    }
}
