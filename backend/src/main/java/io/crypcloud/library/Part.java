package io.crypcloud.library;

import java.util.*;
import jakarta.persistence.*;
import org.springframework.data.jpa.repository.JpaRepository;

@Entity
class Part {
    @Id UUID id;
    UUID originalId;
    int ordinal;
    String digest;
}

interface Parts extends JpaRepository<Part,UUID> {
    Optional<Part> findByOriginalIdAndOrdinal(UUID id, int ordinal);
    List<Part> findByOriginalIdOrderByOrdinal(UUID id);
    long countByOriginalIdAndOrdinalGreaterThanEqual(UUID id, int min);
}
