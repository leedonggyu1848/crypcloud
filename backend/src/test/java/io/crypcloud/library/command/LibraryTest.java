package io.crypcloud.library.command;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class LibraryTest {
    @Autowired MockMvc mvc;
    @Autowired org.springframework.jdbc.core.JdbcTemplate db;

    @Test
    void readCannotProvisionAVault() throws Exception {
        mvc.perform(get("/api/library").with(user("without-vault")))
                .andExpect(status().isNotFound());
        org.junit.jupiter.api.Assertions.assertEquals(
                0,
                db.queryForObject(
                        "select count(*) from vault where owner_id=?",
                        Integer.class,
                        "without-vault"));
    }

    @Autowired io.crypcloud.vault.command.Vaults vaults;
    @Autowired org.springframework.transaction.support.TransactionTemplate tx;

    void provision(String owner) {
        tx.executeWithoutResult(status -> vaults.initialize(owner));
    }

    @Autowired ObjectMapper json;

    @Test
    void restoringParentRecoversNestedFoldersAndRejectsNewChildrenWhileTrashed() throws Exception {
        var me = "tree";
        var created =
                mvc.perform(
                                post("/api/folders")
                                        .with(user(me))
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content("{\"name\":\"top\"}"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse();
        String id = json.readTree(created.getContentAsString()).get("id").asText();
        var body = json.writeValueAsString(java.util.Map.of("name", "child", "parentId", id));
        mvc.perform(
                        post("/api/folders")
                                .with(user(me))
                                .with(csrf())
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isOk());
        mvc.perform(delete("/api/folders/" + id + "?revision=0").with(user(me)).with(csrf()))
                .andExpect(status().isOk());
        mvc.perform(get("/api/library").with(user(me)))
                .andExpect(jsonPath("$.folders.length()").value(1))
                .andExpect(jsonPath("$.folders[0].trashed").value(true));
        mvc.perform(
                        post("/api/folders")
                                .with(user(me))
                                .with(csrf())
                                .contentType("application/json")
                                .content(body))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/folders/" + id + "/restore?revision=1").with(user(me)).with(csrf()))
                .andExpect(status().isOk());
        mvc.perform(get("/api/library").with(user(me)))
                .andExpect(jsonPath("$.folders.length()").value(2))
                .andExpect(jsonPath("$.folders[0].trashed").value(false));
    }

    @Test
    void firstConcurrentReadsShareOneVault() throws Exception {
        provision("new-user");
        try (var pool = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var tasks = new java.util.ArrayList<java.util.concurrent.Future<String>>();
            for (int i = 0; i < 4; i++)
                tasks.add(
                        pool.submit(
                                () -> {
                                    var response =
                                            mvc.perform(get("/api/library").with(user("new-user")))
                                                    .andExpect(status().isOk())
                                                    .andReturn()
                                                    .getResponse();
                                    return json.readTree(response.getContentAsString())
                                            .get("vaultId")
                                            .asText();
                                }));
            for (var task : tasks)
                org.junit.jupiter.api.Assertions.assertEquals(tasks.getFirst().get(), task.get());
        }
    }

    @Test
    void foldersAreScopedAndAcyclic() throws Exception {
        provision("bob");
        var request = "{\"name\":\"Projects\"}";
        var data =
                mvc.perform(
                                post("/api/folders")
                                        .with(user("alice"))
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(request))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        var id = json.readTree(data).get("id").asText();
        mvc.perform(get("/api/library").with(user("bob")))
                .andExpect(jsonPath("$.folders").isEmpty());
        mvc.perform(delete("/api/folders/" + id + "?revision=0").with(user("bob")).with(csrf()))
                .andExpect(status().isNotFound());
        mvc.perform(
                        put("/api/folders/" + id)
                                .with(user("alice"))
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"name\":\"test\",\"parentId\":\"" + id + "\"}"))
                .andExpect(status().isConflict());
        mvc.perform(
                        post("/api/folders")
                                .with(user("alice"))
                                .with(csrf())
                                .contentType("application/json")
                                .content(request))
                .andExpect(status().isConflict());
    }
}
