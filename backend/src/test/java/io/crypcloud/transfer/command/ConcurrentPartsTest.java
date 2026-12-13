package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;

import io.crypcloud.library.query.file.Library;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.transfer.query.TransferQueries;
import io.crypcloud.vault.Mode;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.concurrent.DelegatingSecurityContextRunnable;
import org.springframework.security.test.context.support.WithMockUser;

@SpringBootTest
@AutoConfigureMockMvc
class ConcurrentPartsTest {
    @Autowired Transfers transfers;
    @Autowired TransferQueries queries;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired Library library;
    @Autowired ContentReader reader;
    @Autowired Staging staging;
    @Autowired org.springframework.jdbc.core.JdbcTemplate db;

    @Test
    @WithMockUser("concurrent-upload")
    void identicalConcurrentPartsPublishOnlyOneObject()
            throws java.util.concurrent.ExecutionException,
                    InterruptedException,
                    java.util.concurrent.TimeoutException {
        var id =
                transfers
                        .begin(new Begin(null, null, 0, Mode.PLAIN, "test", "text/plain", 2L))
                        .id();
        byte[] data = {7, 8};
        Runnable put = () -> writer.upload(id, 0, data, ContentRules.digest(data));
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var first = pool.submit(new DelegatingSecurityContextRunnable(put));
            var second = pool.submit(new DelegatingSecurityContextRunnable(put));
            first.get(5, TimeUnit.SECONDS);
            second.get(5, TimeUnit.SECONDS);
        }
        assertThat(queries.progress(id).completed()).isOne();
        publication.commit(id, "ok");
        assertThat(library.browse().used()).isEqualTo(2);
        assertThat(reader.read(id, 0)).isEqualTo(data);
    }

    @Test
    void stagedObjectsSurviveUntilLeaseExpires() {
        var id = staging.stage(new byte[] {1});
        staging.sweep();
        assertThat(staging.store().get(id)).containsExactly(1);
        db.update("update staged_object set expires=current_timestamp where id=?", id);
        staging.sweep();
        assertThat(db.queryForList("select id from staged_object where id=?", id)).isEmpty();
    }
}
