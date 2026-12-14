package io.crypcloud.security;

import io.crypcloud.account.Identity;
import io.crypcloud.account.command.AccountCommands;
import jakarta.servlet.http.HttpServletRequest;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
class SessionController {
    private final AccountCommands accounts;
    private final Attempts attempts;
    private final boolean enabled;

    private final boolean diagnostics;

    SessionController(
            AccountCommands accounts,
            Attempts attempts,
            @Value("${cloud.signup:false}") boolean enabled,
            @Value("${WEB_DIAGNOSTICS:false}") boolean diagnostics) {
        this.diagnostics = diagnostics;
        this.accounts = accounts;
        this.attempts = attempts;
        this.enabled = enabled;
    }

    record Session(
            String username,
            UUID accountId,
            boolean admin,
            boolean signup,
            boolean diagnostics,
            String csrf) {}

    @GetMapping("/api/session")
    Session current(
            @AuthenticationPrincipal Identity user,
            @io.swagger.v3.oas.annotations.Parameter(hidden = true) CsrfToken token) {
        return new Session(
                user == null ? null : user.login,
                user == null ? null : user.id,
                user != null && user.admin,
                enabled,
                diagnostics,
                token.getToken());
    }

    record Signup(String loginId, String password) {
        @Override
        public String toString() {
            return "Signup";
        }
    }

    @PostMapping("/api/signup")
    @io.swagger.v3.oas.annotations.responses.ApiResponse(
            responseCode = "201",
            description = "Created")
    @io.swagger.v3.oas.annotations.responses.ApiResponse(
            responseCode = "409",
            description = "Duplicate login")
    ResponseEntity<Void> signup(@RequestBody Signup body, HttpServletRequest request) {
        if (!enabled) throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        var ticket = attempts.reserve(true, request.getRemoteAddr(), body.loginId());
        if (ticket.retry() > 0)
            return ResponseEntity.status(429)
                    .header("Retry-After", Long.toString(ticket.retry()))
                    .build();
        accounts.signup(body.loginId(), body.password());
        return ResponseEntity.status(201).build();
    }

    record ChangePassword(String oldPassword, String password) {
        @Override
        public String toString() {
            return "ChangePassword";
        }
    }

    @PostMapping("/api/password")
    void changePassword(@AuthenticationPrincipal Identity user, @RequestBody ChangePassword body) {
        accounts.password(user, body.oldPassword(), body.password());
    }
}
