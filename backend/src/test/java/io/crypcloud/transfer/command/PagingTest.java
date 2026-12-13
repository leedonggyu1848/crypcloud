package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.Revision;
import io.crypcloud.library.command.file.MoveFiles;
import io.crypcloud.library.command.file.SetFavorite;
import io.crypcloud.library.command.folder.FolderEdits;
import io.crypcloud.library.command.trash.FileTrash;
import io.crypcloud.library.command.trash.FolderTrash;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.vault.Mode;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.test.context.support.WithMockUser;

@SpringBootTest
@AutoConfigureMockMvc
class PagingTest {
    @Autowired Library library;
    @Autowired io.crypcloud.library.query.search.SearchIndex index;
    @Autowired org.springframework.jdbc.core.JdbcTemplate jdbc;

    @Test
    @WithMockUser("sync")
    void indexScopeAndRemovedIds() {
        var folder = folderEdits.saveFolder(null, null, "root", 0).id();
        var id = add(folder);
        var foreign = UUID.randomUUID();
        jdbc.update("insert into index_change values ('other',?,true,0,false)", foreign);
        var first = index.load(null, null, false);
        assertThat(first.files()).extracting(Library.Item::id).containsExactly(id);
        assertThat(first.folders()).hasSize(1);
        assertThat(index.load(0L, null, true).files()).isEmpty();
        trash.trash(folder, 0);
        assertThat(index.load(0L, null, false).removedFiles()).containsExactly(id);
        assertThatThrownBy(() -> index.load(-1L, null, true)).isInstanceOf(Failure.class);
    }

    @Test
    @WithMockUser("sync-tree")
    void subtreeCommandsRepublishDescendantsAndDetachedTrash() {
        var root = folderEdits.saveFolder(null, null, "tree", 0);
        var child = folderEdits.saveFolder(null, root.id(), "child", 0);
        var nested = add(child.id());
        var detached = add(child.id());
        var prior =
                library.browse().files().stream()
                        .filter(file -> file.id().equals(detached))
                        .findFirst()
                        .orElseThrow();
        fileTrash.trash(detached, prior.revision(), false);
        // Clear the previous keys to observe exactly which IDs each command reports on H2.
        jdbc.update("delete from index_change where owner_id='sync-tree'");
        trash.trash(root.id(), 0);
        var hidden = index.load(0L, null, false);
        assertThat(hidden.removedFolders()).containsExactly(child.id());
        assertThat(hidden.removedFiles()).containsExactly(nested);
        assertThat(hidden.files()).extracting(Library.Item::id).containsExactly(detached);
        jdbc.update("delete from index_change where owner_id='sync-tree'");
        trash.restore(root.id(), 1);
        var restored = index.load(0L, null, false);
        assertThat(restored.folders()).hasSize(2);
        assertThat(restored.files()).extracting(Library.Item::id).containsExactly(nested);
    }

    @Autowired FileTrash fileTrash;
    @Autowired MoveFiles move;
    @Autowired SetFavorite favorite;

    @Autowired FolderEdits folderEdits;
    @Autowired FolderTrash trash;
    @Autowired Transfers transfers;
    @Autowired UploadPublication publication;

    @Test
    @WithMockUser("ancestry")
    void rejectAncestorCycle() {
        var root = folderEdits.saveFolder(null, null, "root", 0);
        var branch = folderEdits.saveFolder(null, root.id(), "branch", 0);
        var leaf = folderEdits.saveFolder(null, branch.id(), "leaf", 0);
        assertThatThrownBy(() -> folderEdits.saveFolder(root.id(), leaf.id(), "moved", 0))
                .isInstanceOf(Failure.class);
        assertThat(folderEdits.saveFolder(leaf.id(), root.id(), "moved", 0).parentId())
                .isEqualTo(root.id());
    }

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
        var batch = both.stream().map(f -> new Revision(f.id(), f.revision())).toList();
        var stale = List.of(batch.getFirst(), new Revision(batch.getLast().id(), 999));
        assertThatThrownBy(() -> fileTrash.trashBatch(stale, false)).isInstanceOf(Failure.class);
        assertThat(library.browse(null, true, null, null).files()).isEmpty();
        fileTrash.trashBatch(batch, false);
        var trash = library.browse(null, true, null, null).files();
        assertThat(trash).hasSize(2);
        fileTrash.trashBatch(
                trash.stream().map(f -> new Revision(f.id(), f.revision())).toList(), true);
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
                        .map(f -> new Revision(f.id(), f.revision()))
                        .toList();
        var stale = batch.get(1);
        var removed = batch.getLast();
        favorite.execute(stale.id(), stale.revision(), true);
        fileTrash.trash(removed.id(), removed.revision(), false);
        jdbc.update("delete from index_change where owner_id='move'");
        assertThat(move.execute(child.id(), batch)).containsExactly(stale.id(), removed.id());
        assertThat(library.browse(null, false, null, null).files())
                .extracting(Library.Item::id)
                .containsExactly(stale.id());
        var moved = library.browse(child.id(), false, null, null).files().getFirst();
        assertThat(moved.id()).isEqualTo(batch.getFirst().id());
        assertThat(index.load(0L, null, false).files())
                .extracting(Library.Item::id)
                .containsExactly(moved.id());
        assertThat(moved.revision()).isEqualTo(batch.getFirst().revision() + 1);
        assertThat(move.execute(null, List.of(new Revision(moved.id(), moved.revision()))))
                .isEmpty();
        trash.trash(parent.id(), parent.revision());
        var current = List.of(new Revision(moved.id(), moved.revision() + 1));
        for (var target : List.of(child.id(), UUID.randomUUID()))
            assertThatThrownBy(() -> move.execute(target, current)).isInstanceOf(Failure.class);
        assertThat(library.browse(null, false, null, null).files()).hasSize(2);
    }

    @Test
    @WithMockUser("repeat-move")
    void sameDestinationPreservesMetadataOnlyForCurrentLiveRevisions() {
        var folder = folderEdits.saveFolder(null, null, "destination", 0);
        add(null);
        var root = library.browse().files().getFirst();
        var initial = List.of(new Revision(root.id(), root.revision()));
        assertThat(move.execute(null, initial)).isEmpty();
        assertThat(library.browse().files()).containsExactly(root);
        assertThat(move.execute(folder.id(), initial)).isEmpty();
        var moved = library.browse().files().getFirst();
        var current = List.of(new Revision(moved.id(), moved.revision()));
        assertThat(move.execute(folder.id(), initial)).containsExactly(root.id());
        assertThat(move.execute(folder.id(), current)).isEmpty();
        assertThat(library.browse().files()).containsExactly(moved);
        fileTrash.trash(moved.id(), moved.revision(), false);
        var trashed = library.browse(null, true, null, null).files().getFirst();
        assertThat(
                        move.execute(
                                folder.id(),
                                List.of(new Revision(trashed.id(), trashed.revision()))))
                .containsExactly(root.id());
    }
}
