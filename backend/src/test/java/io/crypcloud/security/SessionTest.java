package io.crypcloud.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class SessionTest {
    @Autowired MockMvc mvc;

    @Test
    void wasmIsOnlyEnabledOnTheSegmentWorker() throws Exception {
        String header = "Content-Security-Policy";
        var response = mvc.perform(get("/api/session")).andReturn().getResponse();
        assertThat(response.getHeader("Cross-Origin-Opener-Policy")).isEqualTo("same-origin");
        assertThat(response.getHeader("Cross-Origin-Embedder-Policy")).isEqualTo("require-corp");
        String standard = response.getHeader(header);
        assertThat(standard).contains("default-src 'self'").doesNotContain("unsafe-eval");
        assertThat(
                        mvc.perform(get("/assets/crypto.worker-a1.js"))
                                .andReturn()
                                .getResponse()
                                .getHeader(header))
                .isEqualTo(standard);
        assertThat(
                        mvc.perform(get("/assets/segment.worker-a1.js"))
                                .andReturn()
                                .getResponse()
                                .getHeader(header))
                .isEqualTo(standard + "; script-src 'self' 'wasm-unsafe-eval'");
    }

    @Test
    void signupRequiresOptIn() throws Exception {
        mvc.perform(get("/api/session")).andExpect(jsonPath("$.signup").value(false));
        mvc.perform(post("/api/signup").with(csrf()).contentType("application/json").content("{}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void sessionRequiresCredentialsAndCsrf() throws Exception {
        mvc.perform(get("/api/session")).andExpect(jsonPath("$.csrf").isNotEmpty());
        mvc.perform(post("/api/login")).andExpect(status().isForbidden());
        mvc.perform(
                        post("/api/login")
                                .with(csrf())
                                .param("username", "admin")
                                .param("password", "wrong"))
                .andExpect(status().isUnauthorized());
        var session =
                (MockHttpSession)
                        java.util.Objects.requireNonNull(
                                mvc.perform(
                                                post("/api/login")
                                                        .with(csrf())
                                                        .param("username", "admin")
                                                        .param("password", "test-password-only"))
                                        .andExpect(status().isNoContent())
                                        .andReturn()
                                        .getRequest()
                                        .getSession(false));
        mvc.perform(get("/api/session").session(session))
                .andExpect(jsonPath("$.username").value("admin"));
        mvc.perform(post("/api/logout").session(session).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/files")).andExpect(status().isUnauthorized());
    }
}
