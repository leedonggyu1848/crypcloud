package io.crypcloud.account.command;

import io.crypcloud.account.Identity;
import io.crypcloud.account.domain.Row;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin")
class AdminController {
    private final Administration admin;

    AdminController(Administration admin) {
        this.admin = admin;
    }

    private Row response(Administration.AccountState state) {
        return new Row(
                state.id(),
                state.loginId(),
                state.status(),
                state.createdAt(),
                state.lastLoginAt(),
                state.revision(),
                state.used(),
                state.capacity(),
                state.quota(),
                0);
    }

    @PatchMapping("/accounts/{id}")
    Row updateAccount(
            @AuthenticationPrincipal Identity actor,
            @PathVariable UUID id,
            @RequestBody Administration.Change change) {
        return response(admin.change(actor, id, change, Administration.Action.UPDATE));
    }

    @PostMapping("/accounts/{id}/revoke-sessions")
    Row revokeSessions(
            @AuthenticationPrincipal Identity actor,
            @PathVariable UUID id,
            @RequestBody Administration.Change change) {
        return response(admin.change(actor, id, change, Administration.Action.REVOKE));
    }
}
