package io.crypcloud.transfer;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface Parts extends JpaRepository<Part, UUID> {
    Optional<Part> findByOriginalIdAndOrdinal(UUID id, int ordinal);

    List<Part> findByOriginalIdOrderByOrdinal(UUID id);

    long countByOriginalIdAndOrdinalGreaterThanEqual(UUID id, int min);
}
