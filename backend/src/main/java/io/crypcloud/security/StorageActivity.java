package io.crypcloud.security;

import io.crypcloud.account.Activity;
import io.crypcloud.account.Identity;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

class StorageActivity extends OncePerRequestFilter {
    private final Activity activity;

    StorageActivity(Activity activity) {
        this.activity = activity;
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
        String length = res.getHeader("Content-Length");
        long bytes =
                "GET".equals(req.getMethod()) && path.contains("/parts/") && length != null
                        ? Long.parseLong(length)
                        : 0;
        try {
            activity.record(user.getUsername(), 0, bytes);
        } catch (org.springframework.dao.DataAccessException
                | org.springframework.transaction.TransactionException
                | org.jooq.exception.DataAccessException failure) {
            // The storage operation has already succeeded. Do not cause a retry or log SQL values.
            org.slf4j.LoggerFactory.getLogger(StorageActivity.class)
                    .warn("Storage metrics unavailable ({})", failure.getClass().getSimpleName());
        }
    }
}
