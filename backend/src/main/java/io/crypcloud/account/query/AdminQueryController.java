package io.crypcloud.account.query;

import io.crypcloud.account.AccountStatus;
import io.crypcloud.account.domain.Row;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin")
@io.swagger.v3.oas.annotations.tags.Tag(name = "admin-controller")
class AdminQueryController {
    private final AdminQueries admin;
    private final Usage usage;

    AdminQueryController(AdminQueries admin, Usage usage) {
        this.admin = admin;
        this.usage = usage;
    }

    @GetMapping("/accounts")
    List<Row> accounts(
            @RequestParam(defaultValue = "") String search,
            @RequestParam(required = false) AccountStatus status,
            @RequestParam(defaultValue = "LOGIN") AdminQueries.Sort sort,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        var end = to == null ? LocalDate.now(ZoneOffset.UTC) : to;
        return admin.list(search, status, sort, page, from == null ? end.minusDays(6) : from, end);
    }

    @GetMapping("/accounts/{id}")
    Row account(@PathVariable UUID id) {
        return admin.detail(id);
    }

    @GetMapping("/audit")
    List<AdminQueries.Audit> audit(@RequestParam(defaultValue = "0") int page) {
        return admin.audit(page);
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
