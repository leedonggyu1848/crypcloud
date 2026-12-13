package io.crypcloud.vault;

import org.springframework.security.core.context.SecurityContextHolder;

public final class CurrentOwner {
    private CurrentOwner() {}

    public static String id() {
        return SecurityContextHolder.getContext().getAuthentication().getName();
    }
}
