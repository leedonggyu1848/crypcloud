package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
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
class PaddedOriginalTest {
    @Autowired Library library;
    @Autowired Vaults vaults;
    @Autowired Transfers transfers;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired ContentReader reader;
    @Autowired JdbcTemplate db;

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
        var manifest = paddedManifest();
        var name = paddedName(id);
        assertThatThrownBy(() -> publication.commit(id, "m2.", name)).isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () ->
                                publication.commit(
                                        id,
                                        manifest.substring(0, 584) + "x" + manifest.substring(585),
                                        name))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> publication.commit(id, manifest, paddedName(UUID.randomUUID())))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> publication.commit(id, manifest, HistoryTest.sealed(id)))
                .isInstanceOf(Failure.class);
        publication.commit(id, manifest, name);
        var snapshot = library.browse();
        assertThat(snapshot.used()).isEqualTo(65552);
        var file = snapshot.files().getFirst();
        assertThat(file.sealedInfo()).isEqualTo(manifest.substring(3, 584));
        assertThat(file.size()).isEqualTo(65536);
        assertThat(file.mime()).isEqualTo("application/octet-stream");
        assertThat(reader.read(id, 0)).hasSize(65552);
    }

    private static String paddedManifest() {
        var encoder = Base64.getEncoder();
        var salt = encoder.encodeToString(new byte[32]);
        var info = salt + "." + encoder.encodeToString(new byte[400]);
        return "m2." + info + "." + salt + "." + encoder.encodeToString(new byte[528]);
    }

    private static String paddedName(UUID id) {
        var encoder = Base64.getEncoder();
        var salt = encoder.encodeToString(new byte[32]);
        return String.join(
                ".",
                "u2",
                id.toString(),
                salt,
                encoder.encodeToString(new byte[12]),
                encoder.encodeToString(new byte[1040]));
    }

    @Test
    @WithMockUser("invalid-buckets")
    void rejectInvalidPaddedBuckets() {
        vaults.registerKey("check");
        assertRejectedBucket(0);
        assertRejectedBucket(65537);
        assertRejectedBucket(1048576 + 65536);
    }

    private void assertRejectedBucket(int size) {
        var begin =
                new Begin(
                        null,
                        null,
                        0,
                        Mode.ENCRYPTED,
                        null,
                        "application/octet-stream",
                        (long) size);
        var id = transfers.begin(begin).id();
        if (size > 0) {
            byte[] part = new byte[size + 16];
            writer.upload(id, 0, part, ContentRules.digest(part));
        }
        assertThatThrownBy(() -> publication.commit(id, paddedManifest(), paddedName(id)))
                .isInstanceOf(Failure.class);
    }
}
