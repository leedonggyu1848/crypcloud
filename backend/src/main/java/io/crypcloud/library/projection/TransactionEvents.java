package io.crypcloud.library.projection;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import java.util.ArrayList;
import java.util.IdentityHashMap;
import java.util.List;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
class TransactionEvents implements LibraryEvents {
    private final List<LibraryProjection> projections;

    TransactionEvents(List<LibraryProjection> projections) {
        this.projections = List.copyOf(projections);
    }

    @Override
    public void collect(LibraryEvent event) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()
                || TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            throw new IllegalStateException("Library changes require a write transaction");
        }
        if (event.files().isEmpty() && event.folders().isEmpty()) return;
        // Spring suspends the synchronization list together with the transaction for REQUIRES_NEW.
        for (var sync : TransactionSynchronizationManager.getSynchronizations()) {
            if (sync instanceof Buffer buffer && buffer.belongsTo(this)) {
                buffer.add(event);
                return;
            }
        }
        var buffer = new Buffer();
        buffer.add(event);
        TransactionSynchronizationManager.registerSynchronization(buffer);
    }

    private final class Buffer implements TransactionSynchronization {
        private final List<LibraryEvent> pending = new ArrayList<>();
        private final IdentityHashMap<Object, Integer> offsets = new IdentityHashMap<>();
        private boolean dispatching;

        boolean belongsTo(TransactionEvents collector) {
            return TransactionEvents.this.equals(collector);
        }

        void add(LibraryEvent event) {
            if (dispatching) throw new IllegalStateException("Recursive library event");
            pending.add(event);
        }

        @Override
        public void savepoint(Object point) {
            offsets.put(point, pending.size());
        }

        @Override
        public void savepointRollback(Object point) {
            // The first event may have registered this buffer after the savepoint.
            pending.subList(offsets.getOrDefault(point, 0), pending.size()).clear();
        }

        @Override
        public void beforeCommit(boolean readOnly) {
            if (pending.isEmpty()) return;
            dispatching = true;

            var batch = List.copyOf(pending);
            for (var projection : projections) projection.apply(batch);
        }
    }
}
