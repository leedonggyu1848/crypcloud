package io.crypcloud.observability;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.ServletException;
import java.io.IOException;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerMapping;

class ObservabilityTest {
    private final EventQueue queue = mock(EventQueue.class);
    private final SimpleMeterRegistry meters = new SimpleMeterRegistry();
    private final Events events = new Events(queue, meters, "test", "sha");
    private final RequestLog filter = new RequestLog(events, meters);

    @Test
    void unhandledExceptionKeepsOnlyTemplateAndSite() throws IOException {
        var req = new MockHttpServletRequest("PUT", "/api/uploads/secret/parts/7");
        req.addHeader("X-Request-Id", "secret");
        req.addHeader("Cookie", "secret");
        req.setQueryString("name=secret");
        req.setAttribute(
                HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/api/uploads/{id}/parts/{index}");
        var res = new MockHttpServletResponse();
        UUID operation = UUID.randomUUID();
        assertThatThrownBy(
                        () ->
                                filter.doFilter(
                                        req,
                                        res,
                                        (request, response) -> {
                                            Context.operation(operation);
                                            throw new ServletException(
                                                    new IOException("secret\nsecret"));
                                        }))
                .isInstanceOf(ServletException.class);
        var captor = ArgumentCaptor.forClass(Object.class);
        verify(queue).offer(captor.capture(), eq(true));
        var mapper = new ObjectMapper();
        var line = mapper.writeValueAsString(captor.getValue());
        assertThat(line).doesNotContain("secret").contains("/api/uploads/{id}/parts/{index}");
        var row = mapper.readTree(line);
        assertThat(row.path("request_id").asText())
                .matches("[0-9a-f]{32}")
                .isEqualTo(res.getHeader("X-Request-Id"));
        assertThat(row.path("operation_id").asText()).isEqualTo(Context.compact(operation));
        assertThat(row.path("attrs").path("status").intValue()).isEqualTo(500);
        assertThat(row.path("error").path("fingerprint").asText()).matches("[0-9a-f]{32}");
        assertThat(MDC.get("operation_id")).isNull();
        assertThat(MDC.get("request_id")).isNull();
        assertThat(meters.get("http.requests").tag("status_class", "5xx").counter().count())
                .isEqualTo(1);
    }

    @Test
    void rejectionSamplingNeverSamplesCounters() throws Exception {
        var statuses = java.util.List.of(401, 403, 409, 429, 404, 400, 503);
        for (int status : statuses) checkStatus(status);
        for (int attempt = 0; attempt < 12; attempt++) checkStatus(401);
        assertThat(meters.get("http.requests").tag("status_class", "4xx").counter().count())
                .isEqualTo(18);
        assertThat(meters.get("http.request.duration").timer().count()).isEqualTo(19);
    }

    private void checkStatus(int status) throws IOException, ServletException {
        var req = new MockHttpServletRequest("POST", "/api/login");
        var res = new MockHttpServletResponse();
        filter.doFilter(req, res, (request, response) -> res.setStatus(status));
        assertThat(res.getHeader("X-Request-Id")).matches("[0-9a-f]{32}");
    }

    @Test
    void frameworkFailureRetainsTypesOnly() {
        var event = new ch.qos.logback.classic.spi.LoggingEvent();
        event.setThrowableProxy(
                new ch.qos.logback.classic.spi.ThrowableProxy(
                        new IllegalStateException("secret", new IOException("sensitive"))));
        assertThat(new ExceptionTypes().convert(event))
                .isEqualTo("java.lang.IllegalStateException -> java.io.IOException");
    }

    @Test
    void rolledBackChangesDoNotCount() {
        var telemetry = new Telemetry(events, meters);
        org.springframework.transaction.support.TransactionSynchronizationManager
                .initSynchronization();
        try {
            telemetry.upload(UUID.randomUUID(), Telemetry.Terminal.PUBLISHED, false, false);
            telemetry.library(io.crypcloud.library.LibraryEvent.Kind.EDITED, 1, 0);
            org.springframework.transaction.support.TransactionSynchronizationManager
                    .getSynchronizations()
                    .forEach(
                            sync ->
                                    sync.afterCompletion(
                                            org.springframework.transaction.support
                                                    .TransactionSynchronization
                                                    .STATUS_ROLLED_BACK));
            assertThat(meters.get("upload.terminal").tag("result", "published").counter().count())
                    .isZero();
            org.mockito.Mockito.verifyNoInteractions(queue);
        } finally {
            org.springframework.transaction.support.TransactionSynchronizationManager
                    .clearSynchronization();
        }
    }

    @Test
    void onlyKnownWebSitesAreAccepted() throws IOException {
        var reports = new WebReports(events, true);
        var session = new MockHttpSession();
        send(reports, session, "{\"v\":1,\"site\":\"VERIFY_PART\"}");
        var captor = ArgumentCaptor.forClass(Object.class);
        verify(queue).offer(captor.capture(), eq(true));
        assertThat(captor.getValue().toString())
                .contains("web.failure", "VERIFY_PART")
                .doesNotContain("request_id");
        reject(new WebReports(events, false), session, "{}", 404);
        reject(reports, session, " ".repeat(1025), 413);
        reject(reports, session, "{\"v\":1,\"site\":\"WORKER\",\"secret\":1}", 400);
        reject(reports, session, "{\"v\":1,\"site\":\"secret\"}", 400);
        reject(reports, session, "{\"v\":1,\"v\":2}", 400);
        reject(reports, session, "", 400);
        reject(reports, session, "{}", 400);
        reject(reports, session, "[]", 400);
        reject(reports, session, "null", 400);
        reject(reports, session, "1", 400);
        reject(reports, session, "{}", 429);
    }

    @Test
    void webRecoveryIsNotAFailureAndReportsCannotIncludeFreeText() throws IOException {
        var reports = new WebReports(events, true);
        var session = new MockHttpSession();
        reject(reports, session, "{\"v\":2,\"first\":\"COPY\",\"site\":\"secret\"}", 400);
        reject(reports, session, "{\"v\":2,\"first\":\"secret\",\"site\":\"COPY\"}", 400);
        reject(
                reports,
                session,
                "{\"v\":2,\"first\":\"COPY\",\"site\":\"COPY\",\"secret\":1}",
                400);
        reject(reports, session, "{\"v\":2,\"first\":\"FFMPEG_RECOVERED\",\"site\":\"COPY\"}", 400);
        reject(reports, session, "{\"v\":2,\"site\":\"COPY\"}", 400);
        send(
                reports,
                session,
                "{\"v\":2,\"first\":\"AAC_UNSUPPORTED\",\"site\":\"FFMPEG_RECOVERED\"}");
        var captor = ArgumentCaptor.forClass(Object.class);
        verify(queue).offer(captor.capture(), eq(false));
        var mapper = new ObjectMapper();
        assertThat(mapper.writeValueAsString(captor.getValue()))
                .contains(
                        "web.recovered",
                        "success",
                        "AAC_UNSUPPORTED",
                        "FFMPEG_RECOVERED",
                        "\"source\":\"web\"")
                .doesNotContain("secret", "error", "request_id", "operation_id");
        assertThat(meters.find("errors").counter()).isNull();
        send(reports, session, "{\"v\":2,\"first\":\"CONVERSION_RUN\",\"site\":\"FFMPEG_MEMORY\"}");
        verify(queue).offer(captor.capture(), eq(true));
        assertThat(mapper.writeValueAsString(captor.getValue()))
                .contains("web.failure", "failed", "CONVERSION_RUN", "FFMPEG_MEMORY")
                .doesNotContain("secret", "request_id", "operation_id");
        assertThat(meters.get("errors").counter().count()).isEqualTo(1);
    }

    private void reject(WebReports reports, MockHttpSession session, String body, int status) {
        assertThatThrownBy(() -> send(reports, session, body))
                .isInstanceOfSatisfying(
                        ResponseStatusException.class,
                        ex -> assertThat(ex.getStatusCode().value()).isEqualTo(status));
    }

    private void send(WebReports reports, MockHttpSession session, String body) throws IOException {
        var req = new MockHttpServletRequest();
        req.setSession(session);
        req.setContent(body.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        reports.reportFailure(req);
    }

    @Test
    void metricsAreOnSeparateListener() throws IOException {
        var config = new Monitoring();
        var registry = config.registry();
        try (var server = config.listener(registry, "127.0.0.1", 0)) {
            registry.counter("usage.write.failures").increment();
            var url =
                    java.net
                            .URI
                            .create(
                                    "http://127.0.0.1:"
                                            + server.server().getAddress().getPort()
                                            + "/metrics")
                            .toURL();
            try (var stream = url.openStream()) {
                assertThat(
                                new String(
                                        stream.readAllBytes(),
                                        java.nio.charset.StandardCharsets.UTF_8))
                        .contains("usage_write_failures_total 1.0");
            }
        }
    }
}
