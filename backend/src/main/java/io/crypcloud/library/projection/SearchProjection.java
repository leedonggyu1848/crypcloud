package io.crypcloud.library.projection;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.persistence.IndexWriter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

@Component
class SearchProjection implements LibraryProjection {
    private final IndexWriter writer;

    SearchProjection(IndexWriter writer) {
        this.writer = writer;
    }

    private record Key(UUID id, boolean directory) {
        IndexWriter.Change change(boolean removed) {
            return new IndexWriter.Change(id, directory, removed);
        }
    }

    @Override
    public void apply(List<LibraryEvent> events) {
        var changes = new LinkedHashMap<String, LinkedHashMap<Key, Boolean>>();
        events.forEach(
                event -> {
                    var owner =
                            changes.computeIfAbsent(
                                    event.owner(), ignored -> new LinkedHashMap<>());
                    boolean removed = event.kind() == LibraryEvent.Kind.PURGED;
                    event.files().forEach(id -> owner.put(new Key(id, false), removed));
                    event.folders().forEach(id -> owner.put(new Key(id, true), removed));
                });
        changes.forEach(
                (owner, rows) -> {
                    var batch =
                            rows.entrySet().stream()
                                    .map(row -> row.getKey().change(row.getValue()))
                                    .toList();
                    writer.apply(owner, batch);
                });
    }
}
