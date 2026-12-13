package io.crypcloud.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.crypcloud.account.command.Activity;
import io.crypcloud.account.query.Accounts;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.HexFormat;
import java.util.List;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest(
        properties =
                "spring.datasource.url=jdbc:h2:mem:isolated;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1")
@AutoConfigureMockMvc
class StorageIsolationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired Accounts accounts;
    @Autowired io.crypcloud.account.command.AccountCommands commands;
    @Autowired DSLContext db;
    @MockitoSpyBean Activity activity;
    private static final String PASS = "test-password-only";
    private static final String JSON = "application/json";
    private static final String UPLOADS = "/api/uploads";
    private static final String FOLDERS = "/api/folders";
    private static final String VERSIONS = "/api/versions/";
    private static final String LIBRARY = "/api/library";

    private MockHttpSession login(String name) throws Exception {
        if (!"admin".equals(name)) commands.signup(name, PASS);
        return (MockHttpSession)
                mvc.perform(
                                post("/api/login")
                                        .with(csrf())
                                        .param("username", name)
                                        .param("password", PASS))
                        .andExpect(status().isNoContent())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    private JsonNode create(MockHttpSession session, String url, String body) throws Exception {
        return json.readTree(
                mvc.perform(post(url).session(session).with(csrf()).contentType(JSON).content(body))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    private String publish(MockHttpSession session, byte[] bytes) throws Exception {
        String version =
                create(
                                session,
                                UPLOADS,
                                "{\"mode\":\"PLAIN\",\"mime\":\"text/plain\",\"name\":\"private\",\"size\":"
                                        + bytes.length
                                        + "}")
                        .get("id")
                        .asText();
        var digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        mvc.perform(
                        put(UPLOADS + "/" + version + "/parts/0")
                                .session(session)
                                .with(csrf())
                                .contentType("application/octet-stream")
                                .header("X-SHA256", digest)
                                .content(bytes))
                .andExpect(status().isOk());
        mvc.perform(
                        post(UPLOADS + "/" + version + "/commit")
                                .session(session)
                                .with(csrf())
                                .contentType(JSON)
                                .content("{\"manifest\":\"ok\"}"))
                .andExpect(status().isOk());
        return version;
    }

    private void rejectForeignHistory(MockHttpSession actor, String id, String version)
            throws Exception {
        var history = "/api/files/" + id + "/versions";
        mvc.perform(get(history).session(actor)).andExpect(status().isNotFound());
        mvc.perform(
                        post(history + "/" + version + "/restore?revision=1")
                                .session(actor)
                                .with(csrf()))
                .andExpect(status().isNotFound());
    }

    private void rejectForeignPurge(MockHttpSession actor, String batch) throws Exception {
        mvc.perform(
                        post("/api/trash/purge")
                                .session(actor)
                                .with(csrf())
                                .contentType(JSON)
                                .content("{\"files\":" + batch + ",\"folders\":[]}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void foreignOperationsLeaveOwnerStateIntact() throws Exception {
        var owner = login("owner");
        var folder = create(owner, FOLDERS, "{\"name\":\"folder\"}").get("id").asText();
        var version = publish(owner, new byte[] {1});
        var library =
                mvc.perform(get(LIBRARY).session(owner))
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        var file = json.readTree(library).get("files").get(0);
        String id = file.get("id").asText();
        long revision = file.get("revision").asLong();
        String batch = "[{\"id\":\"" + id + "\",\"revision\":" + revision + "}]";
        String draft =
                create(
                                owner,
                                UPLOADS,
                                "{\"mode\":\"PLAIN\",\"mime\":\"text/plain\",\"name\":\"draft\",\"size\":0}")
                        .get("id")
                        .asText();
        for (var actor : List.of(login("peer"), login("admin"))) {
            rejectForeignHistory(actor, id, version);
            rejectForeignPurge(actor, batch);
            mvc.perform(get(LIBRARY).session(actor).param("folder", folder))
                    .andExpect(status().isNotFound());
            mvc.perform(delete(FOLDERS + "/" + folder + "?revision=0").session(actor).with(csrf()))
                    .andExpect(status().isNotFound());
            mvc.perform(
                            post(FOLDERS)
                                    .session(actor)
                                    .with(csrf())
                                    .contentType(JSON)
                                    .content("{\"name\":\"new\",\"parentId\":\"" + folder + "\"}"))
                    .andExpect(status().isNotFound());
            mvc.perform(
                            delete("/api/files/" + id + "?revision=" + revision)
                                    .session(actor)
                                    .with(csrf()))
                    .andExpect(status().isNotFound());
            mvc.perform(
                            post("/api/files/trash-batch?restore=false")
                                    .session(actor)
                                    .with(csrf())
                                    .contentType(JSON)
                                    .content(batch))
                    .andExpect(status().isNotFound());
            mvc.perform(post(VERSIONS + version + "/playback?count=2").session(actor).with(csrf()))
                    .andExpect(status().isNotFound());
            mvc.perform(delete(UPLOADS + "/" + draft).session(actor).with(csrf()))
                    .andExpect(status().isNotFound());
            mvc.perform(
                            post(UPLOADS + "/" + draft + "/commit")
                                    .session(actor)
                                    .with(csrf())
                                    .contentType(JSON)
                                    .content("{\"manifest\":\"ok\"}"))
                    .andExpect(status().isNotFound());
        }
        mvc.perform(get(LIBRARY).session(owner)).andExpect(content().json(library));
        mvc.perform(get(UPLOADS + "/" + draft).session(owner))
                .andExpect(jsonPath("$.published").value(false));
    }

    @Test
    void repeatedReadsOnlyRecordActivityOncePerUtcDay() throws Exception {
        var session = login("daily-reader");
        var owner = accounts.loadUserByUsername("daily-reader").getUsername();
        mvc.perform(get(LIBRARY).session(session)).andExpect(status().isOk());
        mvc.perform(get("/api/directories").session(session)).andExpect(status().isOk());
        org.mockito.Mockito.verify(activity).record(owner, 0, 0);
        session.setAttribute(
                StorageActivity.RECORDED_DAY, LocalDate.now(ZoneOffset.UTC).minusDays(1));
        mvc.perform(get(LIBRARY).session(session)).andExpect(status().isOk());
        mvc.perform(get(LIBRARY).session(session)).andExpect(status().isOk());
        org.mockito.Mockito.verify(activity, org.mockito.Mockito.times(2)).record(owner, 0, 0);
    }

    @Test
    void countRepeatedSuccessfulBodiesAndIsolateMetricFailure() throws Exception {
        var member = login("streamer");
        var identity = accounts.loadUserByUsername("streamer");
        byte[] bytes = {1, 2, 3, 4};
        var part = VERSIONS + publish(member, bytes) + "/parts/0";
        var admin = login("admin");
        mvc.perform(get(part).session(admin)).andExpect(status().isNotFound());
        mvc.perform(head(part).session(member)).andExpect(status().isOk());
        for (int i = 0; i < 2; i++)
            mvc.perform(get(part).session(member)).andExpect(content().bytes(bytes));
        var today = LocalDate.now(ZoneOffset.UTC);
        mvc.perform(
                        get("/api/admin/accounts/"
                                        + identity.id
                                        + "/usage?from="
                                        + today
                                        + "&to="
                                        + today)
                                .session(admin))
                .andExpect(jsonPath("$.transferred").value(8))
                .andExpect(jsonPath("$.days[0].transferred").value(8))
                .andExpect(jsonPath("$.uploads").value(1));
        doThrow(new org.springframework.transaction.CannotCreateTransactionException("unavailable"))
                .when(activity)
                .record(identity.getUsername(), 0, bytes.length);
        mvc.perform(get(part).session(member))
                .andExpect(status().isOk())
                .andExpect(content().bytes(bytes));
    }

    @Test
    @Transactional
    void retainExactly366UtcDatesAndNeverMoveStartBackwards() {
        var today = LocalDate.now(ZoneOffset.UTC);
        var cutoff = today.minusDays(365);
        db.execute(
                "update usage_start set started=?",
                cutoff.minusDays(10).atStartOfDay().atOffset(ZoneOffset.UTC));
        for (var day : List.of(cutoff.minusDays(1), cutoff, today)) {
            db.execute("insert into usage_day(owner_id, recorded) values('retention',?)", day);
        }
        activity.expire();
        assertThat(
                        db.fetch(
                                        "select recorded from usage_day where owner_id='retention' order by recorded")
                                .getValues(0, LocalDate.class))
                .containsExactly(cutoff, today);
        assertThat(started()).isEqualTo(cutoff);
        db.execute(
                "update usage_start set started=?", today.atStartOfDay().atOffset(ZoneOffset.UTC));
        activity.expire();
        assertThat(started()).isEqualTo(today);
    }

    private LocalDate started() {
        return db.fetch("select started from usage_start")
                .getFirst()
                .get(0, java.time.OffsetDateTime.class)
                .withOffsetSameInstant(ZoneOffset.UTC)
                .toLocalDate();
    }
}
