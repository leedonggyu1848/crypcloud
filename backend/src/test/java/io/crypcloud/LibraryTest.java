package io.crypcloud;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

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
    @Autowired ObjectMapper json;

    @Test
    void firstConcurrentReadsShareOneVault() throws Exception {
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
