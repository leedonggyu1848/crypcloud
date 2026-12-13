package io.crypcloud.transfer;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface Parts extends JpaRepository<Part, UUID>, PartInsert {
    Optional<Part> findByOriginalIdAndOrdinal(UUID id, int ordinal);

    @org.springframework.data.jpa.repository.Query(
            "select p.id from Part p where p.originalId=?1 order by p.ordinal")
    List<UUID> batch(UUID id, org.springframework.data.domain.Pageable page);

    @org.springframework.data.jpa.repository.Query(
            "select case when count(p)=coalesce(max(p.ordinal),-1)+1 then count(p) else -1 end from Part p where p.originalId=?1 and p.ordinal>=0")
    long prefix(UUID id);

    @org.springframework.data.jpa.repository.Query(
            "select p.digest from Part p where p.originalId=?1 and p.ordinal>=0 order by p.ordinal")
    List<String> digests(UUID id);

    long countByOriginalIdAndOrdinalGreaterThanEqual(UUID id, int min);
}
