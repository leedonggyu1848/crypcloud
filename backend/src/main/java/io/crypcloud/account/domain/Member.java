package io.crypcloud.account.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.util.UUID;

@Entity
@Table(name = "account")
public class Member {
    @Id private UUID accountId;

    @Column(nullable = false)
    private String loginId;

    @Column(nullable = false)
    private String passwordHash;

    public String hash() {
        return passwordHash;
    }
}
