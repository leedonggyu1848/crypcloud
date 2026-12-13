package io.crypcloud.account.persistence;

import io.crypcloud.account.domain.Member;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.repository.Repository;

public interface Members extends Repository<Member, UUID> {
    Optional<Member> findByLoginId(String login);
}
