package io.crypcloud.security;

import io.crypcloud.account.Identity;
import io.crypcloud.account.command.Activity;
import io.crypcloud.observability.Telemetry;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

class StorageActivity extends OncePerRequestFilter {
    static final String RECORDED_DAY = StorageActivity.class.getName() + ".day";
    private final Activity activity;
    private final Telemetry telemetry;

    static void mark(HttpServletRequest req, LocalDate day) {
        var session = req.getSession(false);
        if (session != null) session.setAttribute(RECORDED_DAY, day);
    }

    StorageActivity(Activity activity, Telemetry telemetry) {
        this.telemetry = telemetry;
        this.activity = activity;
    }

    private boolean recordedToday(HttpServletRequest request) {
        var session = request.getSession(false);
        return session != null
                && LocalDate.now(ZoneOffset.UTC).equals(session.getAttribute(RECORDED_DAY));
    }

    private long transferred(HttpServletRequest req, HttpServletResponse res) {
        String length = res.getHeader("Content-Length");
        return "GET".equals(req.getMethod())
                        && req.getRequestURI().contains("/parts/")
                        && length != null
                ? Long.parseLong(length)
                : 0;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        chain.doFilter(req, res);
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null
                || !(auth.getPrincipal() instanceof Identity user)
                || res.getStatus() != 200) return;
        String path = req.getRequestURI();
        if (!path.matches(
                "/api/(library|directories|folders|files|uploads|versions|key-check)(/.*)?"))
            return;
        long bytes = transferred(req, res);
        // Login records today's activity. A session can also span UTC midnight.
        if (bytes == 0 && recordedToday(req)) return;
        try {
            mark(req, activity.record(user.getUsername(), 0, bytes));
        } catch (org.springframework.dao.DataAccessException
                | org.springframework.transaction.TransactionException
                | org.jooq.exception.DataAccessException failure) {
            // The storage operation has already succeeded. Do not cause a retry or log SQL values.
            telemetry.usageFailure(bytes > 0);
        }
    }
}
