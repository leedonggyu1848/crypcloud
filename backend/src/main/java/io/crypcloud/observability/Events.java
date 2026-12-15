package io.crypcloud.observability;

import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class Events {
    private final EventQueue queue;
    private final String environment;
    private final String release;
    private final MeterRegistry meters;

    Events(
            EventQueue queue,
            MeterRegistry meters,
            @Value("${LOG_ENV:local}") String environment,
            @Value("${RELEASE:dev}") String release) {
        this.queue = queue;
        this.meters = meters;
        this.environment = label(environment);
        this.release = label(release);
    }

    @org.springframework.context.event.EventListener
    void started(
            org.springframework.boot.web.servlet.context.ServletWebServerInitializedEvent event) {
        emit(
                "server.started",
                Result.success(),
                Map.of("port", event.getWebServer().getPort()),
                null);
    }

    private static String label(String value) {
        return value.matches("[a-zA-Z0-9_.-]{1,64}") ? value : "unknown";
    }

    record Result(String outcome, String code, String type, String site) {
        static Result success() {
            return new Result("success", null, null, null);
        }

        static Result failure(String code, String type, String site) {
            return new Result("failed", code, type, site);
        }

        static Result rejected(String code) {
            return new Result("rejected", code, null, null);
        }

        String level() {
            return switch (outcome) {
                case "failed" -> "ERROR";
                case "partial", "deferred" -> "WARN";
                default -> "INFO";
            };
        }
    }

    void emit(String event, Result result, Map<String, ?> attrs, Long elapsed) {
        emit(event, result, attrs, elapsed, MDC.get("operation_id"));
    }

    void emit(String event, Result result, Map<String, ?> attrs, Long elapsed, String operation) {
        String source =
                switch (event) {
                    case "web.failure", "web.recovered" -> "web";
                    case "server.started" -> "api";
                    default -> source();
                };
        var row = new LinkedHashMap<String, Object>();
        row.put("v", 1);
        row.put("ts", Instant.ofEpochMilli(System.currentTimeMillis()).toString());
        row.put("event", event);
        row.put("event_id", Context.id());
        row.put("env", environment);
        row.put("release", release);
        row.put("source", source);
        row.put("level", result.level());
        row.put("outcome", result.outcome());
        if (!source.equals("web") && MDC.get("request_id") != null)
            row.put("request_id", MDC.get("request_id"));
        if (operation != null) row.put("operation_id", operation);
        if (elapsed != null) row.put("duration_ms", elapsed);
        if (result.code() != null) row.put("code", result.code());
        if (result.type() != null) {
            String fingerprint =
                    fingerprint(
                            String.join(
                                    "|",
                                    source,
                                    event,
                                    result.code(),
                                    result.type(),
                                    result.site()));
            row.put(
                    "error",
                    Map.of(
                            "type",
                            result.type(),
                            "site",
                            result.site(),
                            "fingerprint",
                            fingerprint));
            meters.counter("errors", "source", source, "event", event, "code", result.code())
                    .increment();
        }
        row.put("attrs", attrs);
        queue.offer(row, !"INFO".equals(result.level()));
    }

    private static String source() {
        return MDC.get("request_id") == null ? "worker" : "api";
    }

    static String fingerprint(String input) {
        try {
            var hash =
                    MessageDigest.getInstance("SHA-256")
                            .digest(input.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(hash, 0, 16);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
