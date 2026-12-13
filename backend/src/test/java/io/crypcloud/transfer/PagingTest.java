package io.crypcloud.transfer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.library.FileEdits;
import io.crypcloud.library.FileTrash;
import io.crypcloud.library.FolderEdits;
import io.crypcloud.library.FolderTrash;
import io.crypcloud.library.Library;
import io.crypcloud.vault.Mode;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class PagingTest {
    @Autowired Library library;
    @Autowired FileTrash fileTrash;
    @Autowired FileEdits fileEdits;
    @Autowired FolderEdits folderEdits;
    @Autowired FolderTrash trash;
    @Autowired Transfers transfers;
    @Autowired UploadPublication publication;

    private UUID add(UUID folder) {
        var upload = transfers.begin(new Begin(folder, null, 0, Mode.PLAIN, "a", "text/plain", 0L));
        publication.commit(upload.id(), "ok");
        return upload.entryId();
    }

    @Test
    @WithMockUser("pages")
    void scopeCursorAndAtomicTrash() {
        var folder = folderEdits.saveFolder(null, null, "dir", 0).id();
        add(folder);
        add(folder);
        var root = add(null);
        assertThat(library.browse(null, false, null, null).files())
                .extracting(Library.Item::id)
                .containsExactly(root);
        var both = library.browse(folder, false, null, null).files();
        assertThat(both).hasSize(2);
        var first = both.getFirst();
        assertThat(library.browse(folder, false, first.modified(), first.id()).files())
                .containsExactly(both.getLast());
        var batch = both.stream().map(f -> new Library.Revision(f.id(), f.revision())).toList();
        var stale = List.of(batch.getFirst(), new Library.Revision(batch.getLast().id(), 999));
        assertThatThrownBy(() -> fileTrash.trashBatch(stale, false))
                .isInstanceOf(ResponseStatusException.class);
        assertThat(library.browse(null, true, null, null).files()).isEmpty();
        fileTrash.trashBatch(batch, false);
        var trash = library.browse(null, true, null, null).files();
        assertThat(trash).hasSize(2);
        fileTrash.trashBatch(
                trash.stream().map(f -> new Library.Revision(f.id(), f.revision())).toList(), true);
        assertThat(library.browse(folder, false, null, null).files()).hasSize(2);
    }

    @Test
    @WithMockUser("move")
    void moveOnlyLiveRevisionsToAnActiveDestination() {
        var parent = folderEdits.saveFolder(null, null, "parent", 0);
        var child = folderEdits.saveFolder(null, parent.id(), "child", 0);
        add(null);
        add(null);
        add(null);
        var batch =
                library.browse(null, false, null, null).files().stream()
                        .map(f -> new Library.Revision(f.id(), f.revision()))
                        .toList();
        var stale = batch.get(1);
        var removed = batch.getLast();
        fileEdits.favorite(stale.id(), stale.revision(), true);
        fileTrash.trash(removed.id(), removed.revision(), false);
        assertThat(fileEdits.moveFiles(child.id(), batch))
                .containsExactly(stale.id(), removed.id());
        assertThat(library.browse(null, false, null, null).files())
                .extracting(Library.Item::id)
                .containsExactly(stale.id());
        var moved = library.browse(child.id(), false, null, null).files().getFirst();
        assertThat(moved.id()).isEqualTo(batch.getFirst().id());
        assertThat(moved.revision()).isEqualTo(batch.getFirst().revision() + 1);
        assertThat(
                        fileEdits.moveFiles(
                                null, List.of(new Library.Revision(moved.id(), moved.revision()))))
                .isEmpty();
        trash.trash(parent.id(), parent.revision());
        var current = List.of(new Library.Revision(moved.id(), moved.revision() + 1));
        for (var target : List.of(child.id(), UUID.randomUUID()))
            assertThatThrownBy(() -> fileEdits.moveFiles(target, current))
                    .isInstanceOf(ResponseStatusException.class);
        assertThat(library.browse(null, false, null, null).files()).hasSize(2);
    }

    @Test
    @WithMockUser("repeat-move")
    void sameDestinationPreservesMetadataOnlyForCurrentLiveRevisions() {
        var folder = folderEdits.saveFolder(null, null, "destination", 0);
        add(null);
        var root = library.browse().files().getFirst();
        var initial = List.of(new Library.Revision(root.id(), root.revision()));
        assertThat(fileEdits.moveFiles(null, initial)).isEmpty();
        assertThat(library.browse().files()).containsExactly(root);
        assertThat(fileEdits.moveFiles(folder.id(), initial)).isEmpty();
        var moved = library.browse().files().getFirst();
        var current = List.of(new Library.Revision(moved.id(), moved.revision()));
        assertThat(fileEdits.moveFiles(folder.id(), initial)).containsExactly(root.id());
        assertThat(fileEdits.moveFiles(folder.id(), current)).isEmpty();
        assertThat(library.browse().files()).containsExactly(moved);
        fileTrash.trash(moved.id(), moved.revision(), false);
        var trashed = library.browse(null, true, null, null).files().getFirst();
        assertThat(
                        fileEdits.moveFiles(
                                folder.id(),
                                List.of(new Library.Revision(trashed.id(), trashed.revision()))))
                .containsExactly(root.id());
    }
}
