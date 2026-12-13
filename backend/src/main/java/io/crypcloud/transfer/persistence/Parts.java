package io.crypcloud.transfer.persistence;

import io.crypcloud.transfer.domain.Part;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface Parts extends JpaRepository<Part, UUID>, PartInsert {
    Optional<Part> findByOriginalIdAndOrdinal(UUID id, int ordinal);

    @org.springframework.data.jpa.repository.Query(
            "select p.id from Part p where p.originalId=?1 order by p.ordinal")
    List<UUID> batch(UUID id, org.springframework.data.domain.Pageable page);

    @org.springframework.data.jpa.repository.Query(
            "select p.id from Part p where p.originalId in ?1 order by p.originalId,p.ordinal")
    List<UUID> batchFor(List<UUID> ids, org.springframework.data.domain.Pageable page);

    long countByOriginalIdAndOrdinalGreaterThanEqual(UUID id, int min);
}
