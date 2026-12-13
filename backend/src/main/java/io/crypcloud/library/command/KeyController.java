package io.crypcloud.library.command;

import io.crypcloud.vault.command.Vaults;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api")
@Tag(name = "library-controller")
class KeyController {
    private final Vaults vaults;

    KeyController(Vaults vaults) {
        this.vaults = vaults;
    }

    record Check(@NotBlank @Size(max = 1024) String value) {}

    @PostMapping("/key-check")
    void register(@Valid @RequestBody Check body) {
        vaults.registerKey(body.value());
    }
}
