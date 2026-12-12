package io.crypcloud.library;

import com.fasterxml.jackson.databind.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class TransferTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    private final String owner = UUID.randomUUID().toString();
    private final byte[] picture = "RIFF0123WEBP123".getBytes();

    private JsonNode start(String mode, int size) throws Exception {
        var body = Map.of("name","test","size",size,"mime","image/png","mode",mode);
        return json.readTree(mvc.perform(post("/api/uploads").with(user(owner)).with(csrf())
                .contentType("application/json").content(json.writeValueAsString(body)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private void finish(String id, int status) throws Exception {
        mvc.perform(post("/api/uploads/"+id+"/commit").with(user(owner)).with(csrf())
                .contentType("application/json").content("{\"manifest\":\"manifest\"}"))
                .andExpect(status().is(status));
    }

    @Test void plainBytesAndThumbnailsRequireCurrentOwnerAndActiveVersion() throws Exception {
        var ticket = start("PLAIN",3);
        String id = ticket.get("id").asText();
        byte[] bytes = {1,2,3};
        String put = "/api/uploads/"+id+"/parts/0";
        String version = "/api/versions/"+id;
        finish(id,409);
        for (int i=0; i<2; i++)
            mvc.perform(put(put).with(user(owner)).with(csrf()).contentType("application/octet-stream")
                    .header("X-SHA256",Transfers.digest(bytes)).content(bytes)).andExpect(status().isOk());
        mvc.perform(get(version).with(user(owner))).andExpect(status().isNotFound());
        finish(id,200);
        finish(id,200);
        mvc.perform(put(version+"/thumbnail").with(user(owner)).with(csrf()).contentType("image/webp")
                .header("X-SHA256",Transfers.digest(picture)).content(picture)).andExpect(status().isOk());
        for (String suffix : List.of("", "/parts/0","/thumbnail")) {
            mvc.perform(get(version+suffix)).andExpect(status().isUnauthorized());
            mvc.perform(get(version+suffix).with(user("another"))).andExpect(status().isNotFound());
            mvc.perform(get(version+suffix).with(user(owner))).andExpect(status().isOk());
        }
        mvc.perform(get(version+"/parts/0").with(user(owner))).andExpect(content().bytes(bytes));
        var snapshot = mvc.perform(get("/api/library").with(user(owner))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        var item = json.readTree(snapshot).get("files").get(0);
        var path = "/api/files/"+item.get("id").asText();
        mvc.perform(delete(path+"?revision="+item.get("revision")).with(user(owner)).with(csrf()))
                .andExpect(status().isOk());
        mvc.perform(get(version+"/thumbnail").with(user(owner))).andExpect(status().isNotFound());
        mvc.perform(get(version+"/parts/0").with(user(owner))).andExpect(status().isNotFound());
    }

    @Test void encryptedContentNeverHasThumbnails() throws Exception {
        mvc.perform(post("/api/key-check").with(user(owner)).with(csrf()).contentType("application/json")
                .content("{\"value\":\"ciphertext\"}")).andExpect(status().isOk());
        String id = start("ENCRYPTED",0).get("id").asText();
        finish(id,200);
        var path = "/api/versions/"+id+"/thumbnail";
        mvc.perform(put(path).with(user(owner)).with(csrf()).contentType("image/webp")
                .header("X-SHA256",Transfers.digest(picture)).content(picture)).andExpect(status().isConflict());
        mvc.perform(get(path).with(user(owner))).andExpect(status().isNotFound());
    }
}
