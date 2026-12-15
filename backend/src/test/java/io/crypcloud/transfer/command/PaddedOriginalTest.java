package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.vault.ManifestFormat;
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
    // Fixed m2 example: 32-byte salt + 400-byte (384-byte plaintext + 16-byte tag) sealed header.
    private static final String FIXED_HEADER =
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=." + "B".repeat(533) + "Q==";
    private static final String FIXED_BODY =
            "HyAeHRwbGhoZGBcWFRQTEhEQDw4NDAsKCQgHBgUEAwI=." + "C".repeat(704);
    private static final String FIXED_MANIFEST = "m2." + FIXED_HEADER + "." + FIXED_BODY;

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
        var manifest = FIXED_MANIFEST;
        var name = paddedName(id);
        assertThatThrownBy(() -> publication.commit(id, "m2.", name)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> publication.commit(id, "m2." + FIXED_HEADER + ".", name))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () ->
                                publication.commit(
                                        id,
                                        "m2." + FIXED_HEADER.substring(0, 580) + "." + FIXED_BODY,
                                        name))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () ->
                                publication.commit(
                                        id, "m2." + FIXED_HEADER + "X." + FIXED_BODY, name))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(
                        () -> publication.commit(id, "m2." + FIXED_HEADER + "x" + FIXED_BODY, name))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> publication.commit(id, manifest, paddedName(UUID.randomUUID())))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> publication.commit(id, manifest, HistoryTest.sealed(id)))
                .isInstanceOf(Failure.class);
        publication.commit(id, manifest, name);
        var snapshot = library.browse();
        assertThat(snapshot.used()).isEqualTo(65552);
        var file = snapshot.files().getFirst();
        assertThat(file.sealedInfo())
                .isEqualTo(FIXED_HEADER)
                .isEqualTo(ManifestFormat.sealedHeader(manifest))
                .hasSize(ManifestFormat.SEALED_HEADER_LENGTH)
                .doesNotContain(FIXED_BODY);
        assertThat(reader.describe(id).manifest()).isEqualTo(manifest);
        assertThat(ManifestFormat.body(reader.describe(id).manifest())).isEqualTo(FIXED_BODY);
        assertThat(file.size()).isEqualTo(65536);
        assertThat(file.mime()).isEqualTo("application/octet-stream");
        assertThat(reader.read(id, 0)).hasSize(65552);
    }

    @Test
    @WithMockUser("legacy-manifest")
    void legacyEncryptedManifestRemainsOpenWithoutSealedHeader() {
        vaults.registerKey("check");
        var begin = new Begin(null, null, 0, Mode.ENCRYPTED, null, "text/plain", 1L);
        var id = transfers.begin(begin).id();
        byte[] data = new byte[17];
        writer.upload(id, 0, data, ContentRules.digest(data));
        var legacyManifest = "AAECAwQ=.legacy-body";
        publication.commit(id, legacyManifest, HistoryTest.sealed(id));
        var file = library.browse().files().getFirst();
        assertThat(file.sealedInfo()).isNull();
        assertThat(reader.describe(id).manifest()).isEqualTo(legacyManifest);
    }

    private static String paddedManifest() {
        return FIXED_MANIFEST;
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
