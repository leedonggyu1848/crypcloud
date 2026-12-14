package io.crypcloud.observability;

import io.crypcloud.observability.Events.Result;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Duration;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import org.slf4j.MDC;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
class RequestLog extends OncePerRequestFilter {
    private static final Set<String> AUTH = Set.of("/api/login", "/api/logout", "/api/signup");
    private static final Set<String> METHODS =
            Set.of("GET", "POST", "DELETE", "PUT", "PATCH", "HEAD", "OPTIONS");
    private final MeterRegistry meters;
    private final Events events;
    private final Map<String, Window> windows = new ConcurrentHashMap<>();

    RequestLog(Events events, MeterRegistry meters) {
        this.events = events;
        this.meters = meters;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        return !req.getRequestURI().startsWith("/api/");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        var previous = MDC.getCopyOfContextMap();
        String id = Context.id();
        MDC.remove("operation_id");
        MDC.put("request_id", id);
        res.setHeader("X-Request-Id", id);
        try {
            observe(req, res, chain);
        } finally {
            Context.restore(previous);
        }
    }

    private void observe(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        long start = System.nanoTime();
        boolean returned = false;
        Result failure = Result.failure("http.unhandled", "unknown", "filter");
        try {
            chain.doFilter(req, res);
            returned = true;
        } catch (ServletException | IOException ex) {
            failure = classify(ex);
            throw ex;
        } finally {
            int status = returned || res.isCommitted() ? res.getStatus() : 500;
            if (!"/api/telemetry".equals(req.getRequestURI()))
                record(req, status, returned ? result(status) : failure, System.nanoTime() - start);
        }
    }

    private static Result classify(Exception ex) {
        var cause = ex.getCause() == null ? ex : ex.getCause();
        String type =
                cause instanceof IOException || cause instanceof java.io.UncheckedIOException
                        ? "io"
                        : "application";
        for (var frame : cause.getStackTrace()) {
            if (frame.getClassName().startsWith("io.crypcloud.")
                    && !frame.getClassName().contains("$$"))
                return Result.failure(
                        "http.unhandled", type, frame.getClassName() + "." + frame.getMethodName());
        }
        return Result.failure("http.unhandled", type, "unknown");
    }

    private static Result result(int status) {
        if (status >= 500) return Result.failure("http.server", "server", "response");
        if (status < 400) return Result.success();
        return Result.rejected(
                switch (status) {
                    case 401 -> "unauthorized";
                    case 403 -> "denied";
                    case 404 -> "missing";
                    case 409 -> "conflict";
                    case 429 -> "rate_limited";
                    default -> "invalid";
                });
    }

    private static String route(HttpServletRequest req) {
        if (AUTH.contains(req.getRequestURI())) return req.getRequestURI();
        var pattern = req.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        return pattern instanceof String path && path.startsWith("/api/") ? path : "unknown";
    }

    private void record(HttpServletRequest req, int status, Result result, long nanos) {
        String route = route(req);
        String method = METHODS.contains(req.getMethod()) ? req.getMethod() : "OTHER";
        meters.counter(
                        "http.requests",
                        "route",
                        route,
                        "method",
                        method,
                        "status_class",
                        status / 100 + "xx")
                .increment();
        Timer.builder("http.request.duration")
                .tags("route", route, "method", method)
                .serviceLevelObjectives(
                        Duration.ofMillis(5),
                        Duration.ofMillis(25),
                        Duration.ofMillis(100),
                        Duration.ofMillis(500),
                        Duration.ofSeconds(1),
                        Duration.ofSeconds(2),
                        Duration.ofSeconds(5),
                        Duration.ofSeconds(30))
                .register(meters)
                .record(nanos, TimeUnit.NANOSECONDS);
        long ms = TimeUnit.NANOSECONDS.toMillis(nanos);
        boolean auth = AUTH.contains(route) && "POST".equals(method);
        if (auth)
            meters.counter(
                            "auth.results",
                            "action",
                            route.substring(5),
                            "outcome",
                            result.outcome())
                    .increment();
        if (ms < 2000 && !include(route, result, auth)) return;
        if (auth && result.type() == null)
            events.emit("auth.result", result, Map.of("action", route.substring(5)), ms);
        events.emit(
                "http.completed",
                result,
                Map.of("route", route, "status", status, "method", method),
                ms);
    }

    private boolean include(String route, Result result, boolean auth) {
        if (result.type() != null) return true;
        if (result.code() != null)
            return windows.computeIfAbsent(result.code(), ignored -> new Window()).allow();
        if (auth) return true;
        if (route.contains("/parts/")
                || route.equals("/api/uploads/{id}")
                || route.endsWith("/encoding/{job}")) return false;
        return ThreadLocalRandom.current().nextInt(100) == 0;
    }

    static final class Window {
        private long start = System.nanoTime();
        private int count;

        synchronized boolean allow() {
            long now = System.nanoTime();
            if (now - start >= TimeUnit.MINUTES.toNanos(1)) {
                start = now;
                count = 0;
            }
            return ++count <= 10;
        }
    }
}
