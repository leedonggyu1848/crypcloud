package io.crypcloud.library.projection;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvent.Kind;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.library.command.folder.FolderEdits;
import io.crypcloud.library.persistence.IndexWriter;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@AutoConfigureMockMvc
class TransactionEventsTest {
    @Autowired TransactionTemplate tx;
    @Autowired LibraryEvents events;
    @Autowired FolderEdits folders;
    @Autowired JdbcTemplate db;

    private boolean recorded(UUID id) {
        return Boolean.TRUE.equals(
                db.queryForObject(
                        "select exists(select 1 from index_change where object_id=?)",
                        Boolean.class,
                        id));
    }

    @Test
    void noCollectionOutsideWriteTransactions() {
        var event = LibraryEvent.file("readOnly", Kind.EDITED, UUID.randomUUID());
        assertThatThrownBy(() -> events.collect(event)).isInstanceOf(IllegalStateException.class);
        var read =
                new TransactionTemplate(
                        java.util.Objects.requireNonNull(tx.getTransactionManager()));
        read.setReadOnly(true);
        assertThatThrownBy(() -> read.executeWithoutResult(status -> events.collect(event)))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void suspendedAndRolledBackTransactionsDoNotLeak() {
        var outer = UUID.randomUUID();
        var inner = UUID.randomUUID();
        var isolated =
                new TransactionTemplate(
                        java.util.Objects.requireNonNull(tx.getTransactionManager()));
        isolated.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        tx.executeWithoutResult(
                status -> {
                    events.collect(LibraryEvent.file("outer", Kind.MOVED, outer));
                    assertThat(recorded(outer)).isFalse();
                    isolated.executeWithoutResult(
                            other ->
                                    events.collect(LibraryEvent.file("inner", Kind.EDITED, inner)));
                    status.setRollbackOnly();
                });
        assertThat(recorded(outer)).isFalse();
        assertThat(recorded(inner)).isTrue();
    }

    @Test
    void oneBatchPerOwnerKeepsTheLastStateForEachObjectType() {
        var writer = mock(IndexWriter.class);
        var collector = new TransactionEvents(List.of(new SearchProjection(writer)));
        var id = UUID.randomUUID();
        tx.executeWithoutResult(
                status -> {
                    collector.collect(LibraryEvent.file("alpha", Kind.EDITED, id));
                    collector.collect(LibraryEvent.file("alpha", Kind.PURGED, id));
                    collector.collect(
                            new LibraryEvent("alpha", Kind.FOLDER_SAVED, List.of(), List.of(id)));
                    collector.collect(LibraryEvent.file("beta", Kind.EDITED, id));
                    verifyNoMoreInteractions(writer);
                });
        verify(writer)
                .apply(
                        "alpha",
                        List.of(
                                new IndexWriter.Change(id, false, true),
                                new IndexWriter.Change(id, true, false)));
        verify(writer).apply("beta", List.of(new IndexWriter.Change(id, false, false)));
        verifyNoMoreInteractions(writer);
    }

    @Test
    @WithMockUser("rollbackProjection")
    void projectionFailureRollsBackTheFlushedCommandAndItsIndex() {
        var failure =
                new TransactionEvents(
                        List.of(
                                batch -> {
                                    throw new IllegalStateException("projection failed");
                                }));
        var id = UUID.randomUUID();
        assertThatThrownBy(
                        () ->
                                tx.executeWithoutResult(
                                        status -> {
                                            folders.saveFolder(null, null, "rollback", 0);
                                            failure.collect(
                                                    LibraryEvent.file(
                                                            "rollbackProjection", Kind.EDITED, id));
                                        }))
                .hasMessageContaining("projection failed");
        assertThat(
                        db.queryForObject(
                                "select count(*) from folder where owner_id='rollbackProjection'",
                                Integer.class))
                .isZero();
        assertThat(
                        db.queryForObject(
                                "select count(*) from index_change where owner_id='rollbackProjection'",
                                Integer.class))
                .isZero();
    }
}
