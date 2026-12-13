package io.crypcloud.account;

import io.crypcloud.access.Role;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.util.UUID;

@Entity
@Table(name = "account")
class Member {
    @Id private UUID accountId;

    @Column(nullable = false)
    private String ownerId;

    @Column(nullable = false)
    private String loginId;

    @Column(nullable = false)
    private String passwordHash;

    private long generation;

    @Enumerated(EnumType.STRING)
    private Role accountRole;

    @Enumerated(EnumType.STRING)
    private AccountStatus status;

    Identity identity() {
        return new Identity(
                accountId,
                ownerId,
                loginId,
                passwordHash,
                generation,
                accountRole,
                status == AccountStatus.ACTIVE);
    }
}
