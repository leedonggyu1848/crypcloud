package io.crypcloud.transfer.command;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.crypcloud.transfer.domain.ContentRules;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class TransferTest {
    @Autowired MockMvc mvc;
    @Autowired io.micrometer.core.instrument.MeterRegistry meters;
    @Autowired ObjectMapper json;
    private final String owner = UUID.randomUUID().toString();
    private final byte[] picture =
            "RIFF0123WEBP123".getBytes(java.nio.charset.StandardCharsets.US_ASCII);

    private JsonNode start(String mode, int size) throws Exception {
        var body =
                new java.util.HashMap<String, Object>(
                        Map.of("size", size, "mime", "image/png", "mode", mode));
        if (mode.equals("PLAIN")) body.put("name", "test");
        return json.readTree(
                mvc.perform(
                                post("/api/uploads")
                                        .with(user(owner))
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(body)))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString());
    }

    private void finish(String id, int status) throws Exception {
        mvc.perform(
                        post("/api/uploads/" + id + "/commit")
                                .with(user(owner))
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"manifest\":\"manifest\"}"))
                .andExpect(status().is(status));
    }

    @Test
    void plainBytesAndThumbnailsRequireCurrentOwnerAndActiveVersion() throws Exception {
        var published = meters.counter("upload.terminal", "result", "published");
        double baseline = published.count();
        var ticket = start("PLAIN", 3);
        String id = ticket.get("id").asText();
        byte[] bytes = {1, 2, 3};
        String put = "/api/uploads/" + id + "/parts/0";
        String version = "/api/versions/" + id;
        finish(id, 409);
        for (int i = 0; i < 2; i++)
            mvc.perform(
                            put(put).with(user(owner))
                                    .with(csrf())
                                    .contentType("application/octet-stream")
                                    .header("X-SHA256", ContentRules.digest(bytes))
                                    .content(bytes))
                    .andExpect(status().isOk());
        mvc.perform(get(version).with(user(owner))).andExpect(status().isNotFound());
        finish(id, 200);
        finish(id, 200);
        org.assertj.core.api.Assertions.assertThat(published.count()).isEqualTo(baseline + 1);
        mvc.perform(
                        put(version + "/thumbnail")
                                .with(user(owner))
                                .with(csrf())
                                .contentType("image/webp")
                                .header("X-SHA256", ContentRules.digest(picture))
                                .content(picture))
                .andExpect(status().isOk());
        for (String suffix : List.of("", "/parts/0", "/thumbnail")) {
            mvc.perform(get(version + suffix)).andExpect(status().isUnauthorized());
            mvc.perform(get(version + suffix).with(user("another")))
                    .andExpect(status().isNotFound());
            mvc.perform(get(version + suffix).with(user(owner))).andExpect(status().isOk());
        }
        mvc.perform(get(version + "/parts/0").with(user(owner))).andExpect(content().bytes(bytes));
        var snapshot =
                mvc.perform(get("/api/library").with(user(owner)))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        var item = json.readTree(snapshot).get("files").get(0);
        var path = "/api/files/" + item.get("id").asText();
        mvc.perform(
                        delete(path + "?revision=" + item.get("revision"))
                                .with(user(owner))
                                .with(csrf()))
                .andExpect(status().isOk());
        mvc.perform(get(version + "/thumbnail").with(user(owner))).andExpect(status().isNotFound());
        mvc.perform(get(version + "/parts/0").with(user(owner))).andExpect(status().isNotFound());
    }

    @Test
    void encryptedContentNeverHasThumbnails() throws Exception {
        mvc.perform(
                        post("/api/key-check")
                                .with(user(owner))
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"value\":\"ciphertext\"}"))
                .andExpect(status().isOk());
        String id = start("ENCRYPTED", 0).get("id").asText();
        finish(id, 409);
        mvc.perform(
                        post("/api/uploads/" + id + "/commit")
                                .with(user(owner))
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        json.writeValueAsString(
                                                Map.of(
                                                        "manifest",
                                                        "manifest",
                                                        "encryptedName",
                                                        HistoryTest.sealed(UUID.fromString(id))))))
                .andExpect(status().isOk());
        var path = "/api/versions/" + id + "/thumbnail";
        mvc.perform(
                        put(path)
                                .with(user(owner))
                                .with(csrf())
                                .contentType("image/webp")
                                .header("X-SHA256", ContentRules.digest(picture))
                                .content(picture))
                .andExpect(status().isConflict());
        mvc.perform(get(path).with(user(owner))).andExpect(status().isNotFound());
    }

    @Test
    void playbackIsBoundToOwnerAndCurrentOriginal() throws Exception {
        String id = start("PLAIN", 0).get("id").asText();
        finish(id, 200);
        var result =
                mvc.perform(
                                post("/api/versions/" + id + "/playback?count=2")
                                        .with(user(owner))
                                        .with(csrf()))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse();
        String copy = json.readTree(result.getContentAsString()).get("id").asText();
        for (int i = 0; i < 2; i++) {
            mvc.perform(
                            put("/api/uploads/" + copy + "/parts/" + i)
                                    .with(user(owner))
                                    .with(csrf())
                                    .contentType("application/octet-stream")
                                    .header("X-SHA256", ContentRules.digest(picture))
                                    .content(picture))
                    .andExpect(status().isOk());
        }
        finish(copy, 200);
        String part = "/api/versions/" + copy + "/parts/1";
        mvc.perform(get(part)).andExpect(status().isUnauthorized());
        mvc.perform(get(part).with(user("other"))).andExpect(status().isNotFound());
        mvc.perform(get(part).with(user(owner))).andExpect(status().isOk());
        var library = mvc.perform(get("/api/library").with(user(owner))).andReturn().getResponse();
        var file = json.readTree(library.getContentAsString()).get("files").get(0);
        var next =
                Map.of(
                        "replace",
                        file.get("id"),
                        "revision",
                        file.get("revision"),
                        "size",
                        0,
                        "mode",
                        "PLAIN",
                        "name",
                        "replacement",
                        "mime",
                        "text/plain");
        var upload =
                mvc.perform(
                                post("/api/uploads")
                                        .with(user(owner))
                                        .with(csrf())
                                        .contentType("application/json")
                                        .content(json.writeValueAsString(next)))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse();
        finish(json.readTree(upload.getContentAsString()).get("id").asText(), 200);
        mvc.perform(get(part).with(user(owner))).andExpect(status().isNotFound());
        mvc.perform(get("/api/versions/" + id).with(user(owner))).andExpect(status().isNotFound());
    }
}
