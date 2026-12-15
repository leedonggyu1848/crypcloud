package io.crypcloud.vault;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import java.util.Base64;
import org.junit.jupiter.api.Test;

class ManifestFormatTest {
    // Fixed m2 example: 32-byte salt + 400-byte (384-byte plaintext + 16-byte tag) sealed header.
    private static final String FIXED_HEADER =
            "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=." + "B".repeat(533) + "Q==";
    private static final String FIXED_BODY =
            "HyAeHRwbGhoZGBcWFRQTEhEQDw4NDAsKCQgHBgUEAwI=." + "C".repeat(704);
    private static final String FIXED_MANIFEST = "m2." + FIXED_HEADER + "." + FIXED_BODY;

    @Test
    void derivesBoundariesFromPlainHeaderAndSealedLength() {
        var encoder = Base64.getEncoder();
        var encodedHeader =
                encoder.encodeToString(new byte[32])
                        + "."
                        + encoder.encodeToString(new byte[384 + 16]);
        assertThat(ManifestFormat.PREFIX).isEqualTo("m2.");
        assertThat(ManifestFormat.SEPARATOR).isEqualTo('.');
        assertThat(ManifestFormat.PLAIN_HEADER_BYTES).isEqualTo(384);
        assertThat(ManifestFormat.SEALED_HEADER_LENGTH)
                .isEqualTo(581)
                .isEqualTo(encodedHeader.length());
        assertThat(ManifestFormat.HEADER_START).isEqualTo(3);
        assertThat(ManifestFormat.SEPARATOR_INDEX).isEqualTo(584);
        assertThat(ManifestFormat.BODY_START).isEqualTo(585);
        assertThat(ManifestFormat.MIN_LENGTH).isEqualTo(586);
        assertThat(ManifestFormat.SQL_HEADER_START).isEqualTo(4);
    }

    @Test
    void splitsFixedExampleIntoSealedHeaderAndBody() {
        assertThat(FIXED_HEADER).hasSize(581);
        assertThat(ManifestFormat.hasHeader(FIXED_MANIFEST)).isTrue();
        assertThat(ManifestFormat.valid(FIXED_MANIFEST)).isTrue();
        assertThat(ManifestFormat.sealedHeader(FIXED_MANIFEST)).isEqualTo(FIXED_HEADER);
        assertThat(ManifestFormat.body(FIXED_MANIFEST)).isEqualTo(FIXED_BODY);
        // SQL SUBSTRING is 1-based; convert back to 0-based slice to confirm identical extraction.
        assertThat(
                        FIXED_MANIFEST.substring(
                                ManifestFormat.SQL_HEADER_START - 1,
                                ManifestFormat.SQL_HEADER_START
                                        - 1
                                        + ManifestFormat.SEALED_HEADER_LENGTH))
                .isEqualTo(FIXED_HEADER);
    }

    @Test
    void rejectsWrongPrefixLengthAndSeparator() {
        var shortHeader = "m2." + FIXED_HEADER.substring(0, 580) + "." + FIXED_BODY;
        var longHeader = "m2." + FIXED_HEADER + "X." + FIXED_BODY;
        var wrongSeparator = "m2." + FIXED_HEADER + "x" + FIXED_BODY;
        var emptyBody = "m2." + FIXED_HEADER + ".";
        var missingSeparator = "m2." + FIXED_HEADER;
        var minBody = "m2." + FIXED_HEADER + ".a";

        assertThat(ManifestFormat.hasHeader(null)).isFalse();
        assertThat(ManifestFormat.valid(null)).isFalse();
        assertThat(ManifestFormat.hasHeader("salt.legacy")).isFalse();
        assertThat(ManifestFormat.valid("salt.legacy")).isFalse();
        assertThat(ManifestFormat.hasHeader("m2.")).isTrue();
        assertThat(ManifestFormat.valid("m2.")).isFalse();
        assertThat(ManifestFormat.valid(shortHeader)).isFalse();
        assertThat(ManifestFormat.valid(longHeader)).isFalse();
        assertThat(ManifestFormat.valid(wrongSeparator)).isFalse();
        assertThat(ManifestFormat.valid(emptyBody)).isFalse();
        assertThat(ManifestFormat.valid(missingSeparator)).isFalse();

        assertThat(ManifestFormat.valid(minBody)).isTrue();
        assertThat(ManifestFormat.sealedHeader(minBody)).isEqualTo(FIXED_HEADER);
        assertThat(ManifestFormat.body(minBody)).isEqualTo("a");

        assertThatThrownBy(() -> ManifestFormat.sealedHeader(emptyBody))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> ManifestFormat.body(wrongSeparator)).isInstanceOf(Failure.class);
    }
}
