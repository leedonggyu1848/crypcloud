package io.crypcloud.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import org.jooq.DSLContext;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@SpringBootTest(
        properties = {
            "cloud.signup=true",
            "spring.datasource.url=jdbc:h2:mem:members;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1"
        })
@AutoConfigureMockMvc
class AccountsTest {
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
    org.springframework.security.crypto.password.PasswordEncoder encoder;

    @Autowired MockMvc mvc;
    @Autowired DSLContext db;
    @Autowired ObjectMapper json;
    private static final String PASS = "test-password-only";
    private static final String ROOT = "/api/admin/accounts";
    private static final String SIGNUP = "/api/signup";

    private MockHttpServletRequestBuilder signup(String name, String password) throws Exception {
        return post(SIGNUP)
                .with(csrf())
                .contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("loginId", name, "password", password)));
    }

    private MockHttpServletRequestBuilder login(String name) {
        return post("/api/login").with(csrf()).param("username", name).param("password", PASS);
    }

    private MockHttpSession session(String name) throws Exception {
        return (MockHttpSession)
                mvc.perform(login(name))
                        .andExpect(status().isNoContent())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    private String id(MockHttpSession session) throws Exception {
        var result = mvc.perform(get("/api/session").session(session)).andReturn();
        return json.readTree(result.getResponse().getContentAsString()).get("accountId").asText();
    }

    @Test
    void policyAndLimits() throws Exception {
        mvc.perform(signup("admin", PASS)).andExpect(status().isBadRequest());
        mvc.perform(signup("AdMiN", PASS)).andExpect(status().isBadRequest());
        mvc.perform(signup("a", PASS)).andExpect(status().isBadRequest());
        mvc.perform(signup("alice", "short")).andExpect(status().isBadRequest());
        mvc.perform(signup("alice", "가".repeat(25))).andExpect(status().isBadRequest());
        mvc.perform(signup("alice", " ".repeat(12))).andExpect(status().isBadRequest());
        mvc.perform(signup("alice", PASS).content("{\"role\":\"ADMIN\"}"))
                .andExpect(status().isBadRequest());
        for (int i = 0; i < 8; i++) {
            mvc.perform(post(SIGNUP)).andExpect(status().isForbidden());
            mvc.perform(signup("bad", "wrong")).andExpect(status().isBadRequest());
        }
        mvc.perform(signup("BAD", PASS))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
        mvc.perform(login("bad")).andExpect(status().isUnauthorized());
    }

    @Test
    void racingSignupsRollbackVault() throws Exception {
        long before = db.fetchCount(org.jooq.impl.DSL.table("vault"));
        Callable<Integer> work =
                () ->
                        mvc.perform(signup(" Race_Name ", PASS))
                                .andReturn()
                                .getResponse()
                                .getStatus();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = pool.submit(work);
            var b = pool.submit(work);
            assertThat(java.util.List.of(a.get(), b.get())).containsExactlyInAnyOrder(201, 409);
        }
        assertThat(db.fetchCount(org.jooq.impl.DSL.table("vault"))).isEqualTo(before + 1);
        var first = session("Race_name");
        var second = session("race_name");
        mvc.perform(
                        post("/api/password")
                                .with(csrf())
                                .session(first)
                                .contentType("application/json")
                                .content(
                                        "{\"oldPassword\":\"test-password-only\",\"password\":\"  replacement  \"}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/library").session(second)).andExpect(status().isUnauthorized());
        mvc.perform(login("race_name")).andExpect(status().isUnauthorized());
    }

    private MockHttpServletRequestBuilder change(
            MockHttpSession admin, String path, int revision, String field) {
        return (path.endsWith("sessions") ? post(path) : patch(path))
                .session(admin)
                .with(csrf())
                .contentType("application/json")
                .content(
                        "{\"reason\":\"testing\",\"confirm\":true,\"revision\":"
                                + revision
                                + field
                                + "}");
    }

    private void verifyQuotaUpdate(MockHttpSession admin, String path) throws Exception {
        var updated =
                mvc.perform(change(admin, path, 0, ",\"quota\":5"))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.capacity").value(5))
                        .andExpect(jsonPath("$.revision").value(1))
                        .andExpect(jsonPath("$.uploads").value(0))
                        .andReturn();
        var detail = mvc.perform(get(path).session(admin)).andExpect(status().isOk()).andReturn();
        assertThat(json.readTree(updated.getResponse().getContentAsString()))
                .isEqualTo(json.readTree(detail.getResponse().getContentAsString()));
    }

    @Test
    void operations() throws Exception {
        mvc.perform(signup("Member", PASS)).andExpect(status().isCreated());
        var member = session("member");
        var other = session("member");
        var admin = session("admin");
        String path = ROOT + "/" + id(member);
        mvc.perform(get(ROOT)).andExpect(status().isUnauthorized());
        mvc.perform(get(ROOT).session(member)).andExpect(status().isForbidden());
        mvc.perform(get("/api/admin/audit").session(member)).andExpect(status().isForbidden());
        mvc.perform(get("/api/library").session(member).header("X-Account", id(admin)))
                .andExpect(status().isUnauthorized());
        mvc.perform(get(path).session(admin))
                .andExpect(jsonPath("$.loginId").value("member"))
                .andExpect(jsonPath("$.passwordHash").doesNotExist());
        mvc.perform(change(admin, path, 0, ",\"role\":\"ADMIN\""))
                .andExpect(status().isBadRequest());
        mvc.perform(change(admin, path, 0, "")).andExpect(status().isBadRequest());
        mvc.perform(change(admin, ROOT + "/" + id(admin), 0, ",\"status\":\"SUSPENDED\""))
                .andExpect(status().isForbidden());
        verifyQuotaUpdate(admin, path);
        mvc.perform(change(admin, path, 0, ",\"quota\":3")).andExpect(status().isConflict());
        String begin = "{\"mode\":\"PLAIN\",\"name\":\"file\",\"size\":5,\"mime\":\"text/plain\"}";
        var result =
                mvc.perform(
                                post("/api/uploads")
                                        .session(member)
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(begin))
                        .andExpect(status().isOk())
                        .andReturn();
        String version =
                json.readTree(result.getResponse().getContentAsString()).get("id").asText();
        mvc.perform(
                        post("/api/uploads")
                                .session(member)
                                .with(csrf())
                                .contentType("application/json")
                                .content(begin))
                .andExpect(status().isConflict());
        mvc.perform(change(admin, path, 1, ",\"quota\":4")).andExpect(status().isConflict());
        for (String endpoint :
                java.util.List.of(
                        "/uploads/" + version,
                        "/versions/" + version,
                        "/versions/" + version + "/parts/0",
                        "/versions/" + version + "/thumbnail")) {
            mvc.perform(get("/api" + endpoint).session(admin)).andExpect(status().isNotFound());
        }
        mvc.perform(change(admin, path, 1, ",\"status\":\"SUSPENDED\"")).andExpect(status().isOk());
        verifySuspendedLogin();
        mvc.perform(get("/api/library").session(member)).andExpect(status().isUnauthorized());
        mvc.perform(change(admin, path, 2, ",\"status\":\"ACTIVE\",\"resetQuota\":true"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/library").session(other)).andExpect(status().isUnauthorized());
        var fresh = session("member");
        mvc.perform(get("/api/library").session(fresh)).andExpect(jsonPath("$.used").value(5));
        mvc.perform(change(admin, path + "/revoke-sessions", 3, "")).andExpect(status().isOk());
        mvc.perform(get("/api/library").session(fresh)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/admin/audit").session(admin))
                .andExpect(jsonPath("$[0].reason").value("testing"));
    }

    @Test
    void metrics() throws Exception {
        mvc.perform(signup("metrics", PASS)).andExpect(status().isCreated());
        var member = session("metrics");
        var admin = session("admin");
        String path = ROOT + "/" + id(member);
        var day = LocalDate.now(ZoneOffset.UTC);
        String range = "?from=" + day.minusDays(1) + "&to=" + day;
        String owner =
                db.fetch("select owner_id from account where login_id='metrics'")
                        .getFirst()
                        .get(0, String.class);
        db.execute(
                "update usage_start set started=?",
                day.minusDays(1).atStartOfDay().atOffset(ZoneOffset.UTC));
        db.execute(
                "insert into usage_day(owner_id,recorded,uploads,transferred) values(?,?,2,120)",
                owner,
                day.minusDays(1));
        mvc.perform(get(path + "/usage" + range).session(member)).andExpect(status().isForbidden());
        mvc.perform(get(path + "/usage" + range).session(admin))
                .andExpect(jsonPath("$.active").value(1))
                .andExpect(jsonPath("$.signups").value(1))
                .andExpect(jsonPath("$.days[0].uploads").value(2))
                .andExpect(jsonPath("$.transferred").value(120));
        mvc.perform(get("/api/admin/usage" + range).session(admin)).andExpect(status().isOk());
        mvc.perform(get(path + "/usage?from=" + day + "&to=" + day.minusDays(1)).session(admin))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        get(path + "/usage?from=" + day.minusDays(2) + "&to=" + day.minusDays(2))
                                .session(admin))
                .andExpect(jsonPath("$.days[0].collected").value(false))
                .andExpect(jsonPath("$.active").value(0));
        for (String sort : java.util.List.of("LOGIN", "RECENT", "RATIO", "UPLOADS", "USED")) {
            mvc.perform(
                            get(ROOT + range + "&search=metr&status=ACTIVE&sort=" + sort)
                                    .session(admin))
                    .andExpect(jsonPath("$[0].uploads").value(2));
        }
    }

    @Test
    void concurrentLimitAndReservationSerialize() throws Exception {
        mvc.perform(signup("racequota", PASS)).andExpect(status().isCreated());
        var user = session("racequota");
        var admin = session("admin");
        String path = ROOT + "/" + id(user);
        var upload =
                post("/api/uploads")
                        .session(user)
                        .with(csrf())
                        .contentType("application/json")
                        .content(
                                "{\"mode\":\"PLAIN\",\"name\":\"race\",\"size\":5,\"mime\":\"text/plain\"}");
        var limit = change(admin, path, 0, ",\"quota\":4");
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var a = pool.submit(() -> mvc.perform(upload).andReturn().getResponse().getStatus());
            var b = pool.submit(() -> mvc.perform(limit).andReturn().getResponse().getStatus());
            assertThat(java.util.List.of(a.get(), b.get())).containsExactlyInAnyOrder(200, 409);
        }
    }

    @Test
    void loginLimitRunsAfterCsrf() throws Exception {
        for (int i = 0; i < 8; i++) {
            mvc.perform(post("/api/login").param("username", "unknown"))
                    .andExpect(status().isForbidden());
            mvc.perform(login("unknown")).andExpect(status().isUnauthorized());
        }
        mvc.perform(login("UNKNOWN"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
        mvc.perform(
                        login("unknown")
                                .with(
                                        request -> {
                                            request.setRemoteAddr("192.0.2.2");
                                            return request;
                                        }))
                .andExpect(status().isUnauthorized());
    }

    private void verifySuspendedLogin() throws Exception {
        org.mockito.Mockito.clearInvocations(encoder);
        mvc.perform(login("member")).andExpect(status().isUnauthorized());
        org.mockito.Mockito.verify(encoder)
                .matches(
                        org.mockito.ArgumentMatchers.eq(PASS),
                        org.mockito.ArgumentMatchers.anyString());
    }
}
