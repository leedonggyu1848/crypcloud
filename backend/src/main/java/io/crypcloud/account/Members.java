package io.crypcloud.account;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.repository.Repository;

interface Members extends Repository<Member, UUID> {
    Optional<Member> findByLoginId(String login);

    boolean existsByAccountIdAndGenerationAndStatus(UUID id, long generation, AccountStatus status);
}
