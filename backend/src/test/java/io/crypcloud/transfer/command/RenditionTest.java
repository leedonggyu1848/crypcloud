package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import io.crypcloud.domain.Failure;
import io.crypcloud.library.command.trash.FileTrash;
import io.crypcloud.library.query.file.Library;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.transfer.query.TransferQueries;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class RenditionTest {
    @Autowired Library library;
    @Autowired FileTrash fileTrash;
    @Autowired Vaults vaults;
    @Autowired Transfers transfers;
    @Autowired TransferQueries queries;
    @Autowired PlaybackCopies copies;
    @Autowired UploadPublication publication;
    @Autowired PartWriter writer;
    @Autowired VersionHistory historyService;
    @Autowired Cleanup cleanup;
    @Autowired OriginalAccess originalAccess;
    @Autowired ContentReader reader;
    @Autowired JdbcTemplate db;
    @Autowired MockMvc mvc;

    private UUID source(Library.Item prior) {
        if (prior == null) vaults.registerKey("check");
        var ticket =
                transfers.begin(
                        new Begin(
                                null,
                                prior == null ? null : prior.id(),
                                prior == null ? 0 : prior.revision(),
                                Mode.ENCRYPTED,
                                null,
                                "video/mp4",
                                0L));
        publication.commit(ticket.id(), "source", HistoryTest.sealed(ticket.id()));
        return ticket.id();
    }

    private UUID upload(UUID source, Integer height, int length) {
        var id = copies.beginPlayback(source, 2, height).id();
        byte[] bytes = new byte[length];
        for (int i = 0; i < 2; i++) writer.upload(id, i, bytes, ContentRules.digest(bytes));
        return id;
    }

    @Test
    @WithMockUser("copy-count")
    void playbackCountIncludesOneInitializationPart() {
        var id = source(null);
        assertThatThrownBy(() -> copies.beginPlayback(id, 1)).isInstanceOf(Failure.class);
        assertThat(copies.beginPlayback(id, 2).count()).isEqualTo(2);
        assertThat(copies.beginPlayback(id, 20_000).count()).isEqualTo(20_000);
        assertThatThrownBy(() -> copies.beginPlayback(id, 20_001)).isInstanceOf(Failure.class);
    }

    @Test
    @WithMockUser("copy-size")
    void requestAndStorageEnforcePlaybackPartSize() throws Exception {
        var id = copies.beginPlayback(source(null), 2).id();
        int limit = 32 * 1024 * 1024;
        db.update("update vault set quota=? where owner_id='copy-size'", 2 * limit);
        var path = "/api/uploads/" + id + "/parts/0";
        var oversized = new byte[limit + 1];
        var digest = ContentRules.digest(oversized);
        assertThatThrownBy(() -> writer.upload(id, 0, oversized, digest))
                .isInstanceOf(Failure.class);
        mvc.perform(
                        put(path)
                                .with(csrf())
                                .contentType("application/octet-stream")
                                .header("X-SHA256", digest)
                                .content(oversized))
                .andExpect(status().isPayloadTooLarge());

        var exact = new byte[limit];
        mvc.perform(
                        put(path)
                                .with(csrf())
                                .contentType("application/octet-stream")
                                .header("X-SHA256", ContentRules.digest(exact))
                                .content(exact))
                .andExpect(status().isOk());
        assertThat(
                        db.queryForObject(
                                "select used_bytes from vault where owner_id='copy-size'",
                                Long.class))
                .isEqualTo(limit);
    }

    @Test
    @WithMockUser("quality")
    void mixedCopiesPreserveOneLibraryRowAndChargeUntilCleanup() {
        var id = source(null);
        var high = upload(id, 1080, 40);
        var legacy = upload(id, null, 20);
        var low = upload(id, 360, 30);
        var duplicate = upload(id, 360, 30);
        publication.commit(high, "high");
        publication.commit(legacy, "old");
        publication.commit(low, "low");
        assertThatThrownBy(() -> publication.commit(duplicate, "duplicate"))
                .isInstanceOf(Failure.class);
        assertThat(library.browse().files())
                .singleElement()
                .extracting(Library.Item::playback)
                .isEqualTo(legacy);
        assertThat(queries.renditions(id))
                .containsExactly(
                        new TransferQueries.Rendition(legacy, 0, 40),
                        new TransferQueries.Rendition(low, 360, 60),
                        new TransferQueries.Rendition(high, 1080, 80));
        assertThat(originalAccess.active(low).mode()).isEqualTo(Mode.ENCRYPTED);
        assertThat(library.browse().used()).isEqualTo(240);
        cleanup.sweepOwner("quality");
        copies.removePlayback(low);
        assertThatThrownBy(() -> reader.read(low, 1)).isInstanceOf(Failure.class);
        assertThat(library.browse().used()).isEqualTo(180);
        db.update("update vault set quota=180 where owner_id='quality'");
        assertThatThrownBy(() -> upload(id, 720, 1)).isInstanceOf(Failure.class);
        db.update("update original set expires=current_timestamp where id=?", low);
        cleanup.sweepOwner("quality");
        assertThat(library.browse().used()).isEqualTo(120);
        publication.commit(upload(id, 360, 30), "new");
        assertThat(reader.read(high, 1)).hasSize(40);
        assertThat(reader.describe(legacy).manifest()).isEqualTo("old");
    }

    @Test
    @WithMockUser("quality-exposure")
    void contentAndProgressShareCurrentVersionExposure() throws Exception {
        var id = source(null);
        var copy = upload(id, 720, 21);
        publication.commit(copy, "ready");
        var item = library.browse().files().getFirst();
        var open = transfers.begin(new Begin(null, null, 0, Mode.ENCRYPTED, null, "video/mp4", 0L));
        assertThat(queries.progress(id).published()).isTrue();
        assertThat(reader.describe(id)).isNotNull();
        assertThat(reader.describe(copy)).isNotNull();
        assertThat(queries.progress(open.id()).published()).isFalse();
        assertThatThrownBy(() -> reader.describe(open.id())).isInstanceOf(Failure.class);

        fileTrash.trash(item.id(), item.revision(), false);
        assertThatThrownBy(() -> queries.progress(id)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> reader.describe(id)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> reader.describe(copy)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> queries.renditions(id)).isInstanceOf(Failure.class);

        mvc.perform(get("/api/uploads/" + id).with(user("other"))).andExpect(status().isNotFound());
        mvc.perform(get("/api/versions/" + copy + "/parts/0").with(user("other")))
                .andExpect(status().isNotFound());
    }

    @Test
    @WithMockUser("quality-open")
    void openProgressRequiresOwner() throws Exception {
        vaults.registerKey("check");
        var open = transfers.begin(new Begin(null, null, 0, Mode.ENCRYPTED, null, "video/mp4", 0L));
        assertThat(queries.progress(open.id()).published()).isFalse();
        assertThatThrownBy(() -> reader.describe(open.id())).isInstanceOf(Failure.class);
        var path = "/api/uploads/" + open.id();
        mvc.perform(get(path).with(user("quality-open")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.published").value(false));
        mvc.perform(get(path).with(user("other"))).andExpect(status().isNotFound());
    }

    @Test
    @WithMockUser("quality-swap")
    void replacedVersionProgressConflictsWhileNewVersionIsReadable() throws Exception {
        var old = source(null);
        var copy = upload(old, 720, 21);
        publication.commit(copy, "ready");
        var item = library.browse().files().getFirst();
        var current = source(item);
        assertThat(queries.progress(current).published()).isTrue();
        assertThat(reader.describe(current)).isNotNull();
        assertThatThrownBy(() -> queries.renditions(old)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> reader.describe(copy)).isInstanceOf(Failure.class);
        mvc.perform(get("/api/uploads/" + old).with(user("quality-swap")))
                .andExpect(status().isConflict());
        mvc.perform(get("/api/versions/" + copy + "/parts/0").with(user("quality-swap")))
                .andExpect(status().isNotFound());
    }

    @Test
    @WithMockUser("quality-api")
    void listingAndDeletionRequireOwner() throws Exception {
        var id = source(null);
        var path = "/api/versions/" + id + "/playback";
        var copy = upload(id, 720, 21);
        upload(id, 360, 18);
        publication.commit(copy, "ready");
        mvc.perform(get(path))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].height").value(720))
                .andExpect(jsonPath("$[0].size").value(42));
        mvc.perform(post(path + "?count=2&height=720").with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(post(path + "?count=2&height=480").with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(post(path + "?count=2&height=0").with(csrf())).andExpect(status().isConflict());
        mvc.perform(post(path + "?count=2").with(csrf())).andExpect(status().isOk());
        mvc.perform(post(path + "?count=2&height=1080").with(csrf())).andExpect(status().isOk());
        mvc.perform(get(path).with(user("other"))).andExpect(status().isNotFound());
        mvc.perform(delete("/api/versions/" + copy + "/playback").with(user("other")).with(csrf()))
                .andExpect(status().isNotFound());
    }

    @Test
    @WithMockUser("quality-replace")
    void replacementInvalidatesEveryQualityEvenAfterRestore() {
        var id = source(null);
        var copy = upload(id, 720, 21);
        var open = upload(id, 360, 18);
        assertThat(library.browse().files().getFirst().hasRenditions()).isFalse();
        publication.commit(copy, "ready");
        var item = library.browse().files().getFirst();
        assertThat(item.playback()).isNull();
        assertThat(item.hasRenditions()).isTrue();
        source(item);
        assertThatThrownBy(() -> queries.renditions(id)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> reader.describe(copy)).isInstanceOf(Failure.class);
        historyService.restoreVersion(
                item.id(), library.browse().files().getFirst().revision(), id);
        assertThat(queries.renditions(id)).isEmpty();
        assertThat(library.browse().files().getFirst().hasRenditions()).isFalse();
        assertThatThrownBy(() -> publication.commit(open, "stale")).isInstanceOf(Failure.class);
    }

    @Test
    void upgradeKeepsLegacyCiphertextAndAccounting() {
        String url = "jdbc:h2:mem:upgrade27;MODE=PostgreSQL;DB_CLOSE_DELAY=-1";
        var old = Flyway.configure().dataSource(url, "sa", "").target("10").load();
        old.migrate();
        var sql = new JdbcTemplate(old.getConfiguration().getDataSource());
        var file = UUID.randomUUID();
        var version = UUID.randomUUID();
        sql.update(
                "insert into vault(owner_id,vault_id,used_bytes) values('old',?,42)",
                UUID.randomUUID());
        sql.update(
                "insert into entry(id,owner_id,name,current_id,modified,revision) values(?,'old','old',?,current_timestamp,1)",
                file,
                version);
        sql.update(
                "insert into original(id,owner_id,entry_id,expected,mode,size_bytes,mime,name,state,manifest,thumbnail_bytes,source_id,segment_count) values(?,'old',?,0,'ENCRYPTED',42,'video/mp4','playback','ACTIVE','sealed',0,?,2)",
                UUID.randomUUID(),
                file,
                version);
        Flyway.configure().dataSource(url, "sa", "").load().migrate();
        assertThat(
                        sql.queryForObject(
                                "select manifest from original where source_id=? and playback_height is null",
                                String.class,
                                version))
                .isEqualTo("sealed");
        assertThat(sql.queryForObject("select used_bytes from vault", Long.class)).isEqualTo(42);
    }
}
