package io.crypcloud.account;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin")
class AdminController {
    private final Administration admin;
    private final Usage usage;

    AdminController(Administration admin, Usage usage) {
        this.admin = admin;
        this.usage = usage;
    }

    @GetMapping("/accounts")
    List<Administration.Row> accounts(
            @RequestParam(defaultValue = "") String search,
            @RequestParam(required = false) AccountStatus status,
            @RequestParam(defaultValue = "LOGIN") Administration.Sort sort,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        var end = to == null ? LocalDate.now(ZoneOffset.UTC) : to;
        return admin.list(search, status, sort, page, from == null ? end.minusDays(6) : from, end);
    }

    @GetMapping("/accounts/{id}")
    Administration.Row account(@PathVariable UUID id) {
        return admin.detail(id);
    }

    @GetMapping("/audit")
    List<Administration.Audit> audit(@RequestParam(defaultValue = "0") int page) {
        return admin.audit(page);
    }

    @PatchMapping("/accounts/{id}")
    Administration.Row updateAccount(
            @AuthenticationPrincipal Identity actor,
            @PathVariable UUID id,
            @RequestBody Administration.Change change) {
        return admin.change(actor, id, change, Administration.Action.UPDATE);
    }

    @PostMapping("/accounts/{id}/revoke-sessions")
    Administration.Row revokeSessions(
            @AuthenticationPrincipal Identity actor,
            @PathVariable UUID id,
            @RequestBody Administration.Change change) {
        return admin.change(actor, id, change, Administration.Action.REVOKE);
    }

    @GetMapping("/usage")
    Usage.Summary usage(@RequestParam LocalDate from, @RequestParam LocalDate to) {
        return usage.report(null, from, to);
    }

    @GetMapping("/accounts/{id}/usage")
    Usage.Summary accountUsage(
            @PathVariable UUID id, @RequestParam LocalDate from, @RequestParam LocalDate to) {
        return usage.report(id, from, to);
    }
}
