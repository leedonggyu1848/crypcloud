package io.crypcloud.transfer;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.concurrent.Semaphore;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
class TransferLimit extends OncePerRequestFilter {
    // Include response serialization in the memory budget, even with virtual threads.
    private final Semaphore slots =
            new Semaphore(Math.clamp(Runtime.getRuntime().maxMemory() / (128L << 20), 1, 16), true);

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getServletPath();
        return !path.contains("/parts/") && !path.endsWith("/thumbnail");
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws IOException, ServletException {
        try {
            slots.acquire();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new ServletException(ex);
        }
        try {
            chain.doFilter(request, response);
        } finally {
            slots.release();
        }
    }
}
