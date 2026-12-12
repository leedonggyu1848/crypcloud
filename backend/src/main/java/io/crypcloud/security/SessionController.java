package io.crypcloud.security;

import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

import java.security.Principal;

@RestController
class SessionController {
    record Session(String username, String csrf) {}

    @GetMapping("/api/session")
    Session current(Principal user, CsrfToken token) {
        return new Session(user == null ? null : user.getName(), token.getToken());
    }
}
