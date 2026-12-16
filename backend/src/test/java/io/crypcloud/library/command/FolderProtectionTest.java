package io.crypcloud.library.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.command.folder.FolderEdits;
import io.crypcloud.library.command.trash.FolderTrash;
import io.crypcloud.library.domain.Directory;
import io.crypcloud.library.domain.DirectoryChange;
import io.crypcloud.library.query.folder.Directories;
import io.crypcloud.vault.command.Vaults;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;

@SpringBootTest
@AutoConfigureMockMvc
class FolderProtectionTest {
    @Autowired Directories directories;
    @Autowired FolderEdits folderEdits;
    @Autowired Vaults vaults;
    @Autowired FolderTrash trash;
    @Autowired JdbcTemplate db;

    private String envelope() {
        return "f1."
                + UUID.randomUUID()
                + "."
                + "A".repeat(43)
                + "=."
                + "B".repeat(16)
                + "."
                + "C".repeat(23)
                + "=";
    }

    @Test
    @WithMockUser("folders22")
    void protectMoveAndRestore() {
        var plain = folderEdits.saveFolder(null, null, "before", 0);
        var cipher = envelope();
        var convert = new DirectoryChange(null, null, plain.revision(), cipher, Map.of());
        assertThatThrownBy(() -> folderEdits.saveFolder(plain.id(), convert))
                .isInstanceOf(Failure.class);
        vaults.registerKey("registered");
        var protectedDir = folderEdits.saveFolder(plain.id(), convert);
        assertThat(protectedDir.sealedName()).isEqualTo(cipher);
        assertThat(
                        db.queryForObject(
                                "select name from folder where id=?", String.class, plain.id()))
                .doesNotContain("before");
        assertThatThrownBy(
                        () ->
                                folderEdits.saveFolder(
                                        plain.id(), null, "leak", protectedDir.revision()))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> folderEdits.saveFolder(null, null, "unchecked", 0))
                .isInstanceOf(Failure.class);
        var snapshot = Map.of(plain.id().toString(), protectedDir.revision());
        var other =
                folderEdits.saveFolder(null, new DirectoryChange(null, "other", 0, null, snapshot));
        assertThatThrownBy(
                        () ->
                                folderEdits.saveFolder(
                                        null,
                                        new DirectoryChange(null, null, 0, envelope(), snapshot)))
                .isInstanceOf(Failure.class);
        var moved =
                folderEdits.saveFolder(
                        plain.id(),
                        new DirectoryChange(
                                other.id(), null, protectedDir.revision(), cipher, Map.of()));
        assertThatThrownBy(
                        () ->
                                folderEdits.saveFolder(
                                        other.id(), moved.id(), "cycle", other.revision()))
                .isInstanceOf(Failure.class);
        trash.trash(moved.id(), moved.revision());
        var deleted =
                directories.list().stream().filter(Directory::trashed).findFirst().orElseThrow();
        assertThatThrownBy(() -> trash.restore(moved.id(), deleted.revision()))
                .isInstanceOf(Failure.class);
        trash.restore(
                moved.id(),
                deleted.revision(),
                new DirectoryChange(other.id(), null, deleted.revision(), cipher, Map.of()));
        assertThat(directories.list())
                .filteredOn(f -> cipher.equals(f.sealedName()))
                .singleElement()
                .matches(f -> !f.trashed() && other.id().equals(f.parentId()));
    }

    @Test
    @WithMockUser("other22")
    void foreignFolder() {
        var foreign = UUID.randomUUID();
        db.update(
                "insert into vault(owner_id,vault_id) values(?,?)", "foreign22", UUID.randomUUID());
        db.update(
                "insert into folder(id,owner_id,name,revision,sealed_name) values(?,?,?,?,?)",
                foreign,
                "foreign22",
                "hidden",
                0,
                envelope());
        assertThat(directories.list()).isEmpty();
        assertThatThrownBy(() -> folderEdits.saveFolder(null, foreign, "child", 0))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> folderEdits.saveFolder(foreign, null, "rename", 0))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> trash.restore(foreign, 0)).isInstanceOf(Failure.class);
    }
}
