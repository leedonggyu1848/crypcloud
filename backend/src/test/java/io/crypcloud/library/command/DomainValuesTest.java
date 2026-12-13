package io.crypcloud.library.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.domain.FileName;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.StorageBytes;
import org.junit.jupiter.api.Test;

class DomainValuesTest {
    @Test
    void validateDisplayNamesBeforeTheyReachAnEntry() {
        assertThat(FileName.renamed("report", Mode.PLAIN).value()).isEqualTo("report");
        assertThatThrownBy(() -> FileName.renamed("report", Mode.ENCRYPTED))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> new FileName(" ")).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> new FileName("a".repeat(2049))).isInstanceOf(Failure.class);
    }

    @Test
    void reservationsCannotReverseTheAccountingDirection() {
        assertThat(new StorageBytes(0).value()).isZero();
        assertThatThrownBy(() -> new StorageBytes(-1)).isInstanceOf(Failure.class);
    }
}
