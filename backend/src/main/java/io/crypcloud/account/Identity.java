package io.crypcloud.account;

import java.util.UUID;
import org.springframework.security.core.userdetails.User;

// Spring's principal name is the immutable storage owner, never the submitted login.
public final class Identity extends User {
    private static final long serialVersionUID = 1L;
    public final UUID id;
    public final String login;
    public final long generation;
    public final boolean admin;

    Identity(
            UUID id,
            String owner,
            String login,
            String hash,
            long generation,
            boolean admin,
            boolean active) {
        super(
                owner,
                hash,
                active,
                true,
                true,
                true,
                User.withUsername(owner)
                        .password(hash)
                        .roles(admin ? new String[] {"USER", "ADMIN"} : new String[] {"USER"})
                        .build()
                        .getAuthorities());
        this.id = id;
        this.login = login;
        this.generation = generation;
        this.admin = admin;
    }

    @Override
    public boolean equals(Object other) {
        return super.equals(other);
    }

    @Override
    public int hashCode() {
        return super.hashCode();
    }
}
