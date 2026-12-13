package io.crypcloud.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.web.filter.OncePerRequestFilter;

class LoginLimit extends OncePerRequestFilter {
    private final Attempts attempts;

    LoginLimit(Attempts attempts) {
        this.attempts = attempts;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws IOException, ServletException {
        if (!req.getRequestURI().equals("/api/login") || !"POST".equals(req.getMethod())) {
            chain.doFilter(req, res);
            return;
        }
        var ticket = attempts.reserve(false, req.getRemoteAddr(), req.getParameter("username"));
        if (ticket.retry() > 0) {
            res.setHeader("Retry-After", Long.toString(ticket.retry()));
            res.setStatus(429);
            return;
        }
        chain.doFilter(req, res);
        if (res.getStatus() == 204) ticket.success().run();
    }
}
