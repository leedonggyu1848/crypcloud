package io.crypcloud.library;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.vault.Vaults;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.web.server.ResponseStatusException;

@SpringBootTest
@AutoConfigureMockMvc
class FolderProtectionTest {
    @Autowired Library library;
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
                .isInstanceOf(ResponseStatusException.class);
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
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> folderEdits.saveFolder(null, null, "unchecked", 0))
                .isInstanceOf(ResponseStatusException.class);
        var snapshot = Map.of(plain.id().toString(), protectedDir.revision());
        var other =
                folderEdits.saveFolder(null, new DirectoryChange(null, "other", 0, null, snapshot));
        assertThatThrownBy(
                        () ->
                                folderEdits.saveFolder(
                                        null,
                                        new DirectoryChange(null, null, 0, envelope(), snapshot)))
                .isInstanceOf(ResponseStatusException.class);
        var moved =
                folderEdits.saveFolder(
                        plain.id(),
                        new DirectoryChange(
                                other.id(), null, protectedDir.revision(), cipher, Map.of()));
        assertThatThrownBy(
                        () ->
                                folderEdits.saveFolder(
                                        other.id(), moved.id(), "cycle", other.revision()))
                .isInstanceOf(ResponseStatusException.class);
        trash.trash(moved.id(), moved.revision());
        var deleted =
                library.directories().stream()
                        .filter(Library.Directory::trashed)
                        .findFirst()
                        .orElseThrow();
        assertThatThrownBy(() -> trash.restore(moved.id(), deleted.revision()))
                .isInstanceOf(ResponseStatusException.class);
        trash.restore(
                moved.id(),
                deleted.revision(),
                new DirectoryChange(other.id(), null, deleted.revision(), cipher, Map.of()));
        assertThat(library.directories())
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
        assertThat(library.directories()).isEmpty();
        assertThatThrownBy(() -> folderEdits.saveFolder(null, foreign, "child", 0))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> folderEdits.saveFolder(foreign, null, "rename", 0))
                .isInstanceOf(ResponseStatusException.class);
        assertThatThrownBy(() -> trash.restore(foreign, 0))
                .isInstanceOf(ResponseStatusException.class);
    }

    @Test
    void upgradeV8() {
        String url = "jdbc:h2:mem:upgrade22;MODE=PostgreSQL;DB_CLOSE_DELAY=-1";
        var legacy = Flyway.configure().dataSource(url, "sa", "").target("8").load();
        legacy.migrate();
        var sql = new JdbcTemplate(legacy.getConfiguration().getDataSource());
        sql.update("insert into vault(owner_id,vault_id) values(?,?)", "old", UUID.randomUUID());
        sql.update(
                "insert into folder(id,owner_id,name,revision) values(?,?,?,?)",
                UUID.randomUUID(),
                "old",
                "original",
                7);
        Flyway.configure().dataSource(url, "sa", "").load().migrate();
        assertThat(
                        sql.queryForObject(
                                "select name from folder where sealed_name is null and revision=7",
                                String.class))
                .isEqualTo("original");
    }
}
