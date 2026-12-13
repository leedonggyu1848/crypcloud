package io.crypcloud.security;

import io.crypcloud.account.Identity;
import io.crypcloud.account.query.Accounts;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.web.filter.OncePerRequestFilter;

class SessionGuard extends OncePerRequestFilter {
    private final Accounts accounts;

    SessionGuard(Accounts accounts) {
        this.accounts = accounts;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/")
                && !request.getRequestURI().startsWith("/v3/");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof Identity user) {
            if (!accounts.current(user)) {
                new SecurityContextLogoutHandler().logout(req, res, auth);
                res.setStatus(401);
                return;
            }
            String expected = req.getHeader("X-Account");
            if (expected != null && !user.id.toString().equals(expected)) {
                res.setStatus(401);
                return;
            }
            if (req.getRequestURI().equals("/api/login")) {
                res.setStatus(403);
                return;
            }
        }
        chain.doFilter(req, res);
    }
}
