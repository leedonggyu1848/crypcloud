package io.crypcloud.library;

import jakarta.persistence.*;

import org.springframework.data.jpa.repository.JpaRepository;

import java.security.*;
import java.util.*;

@Entity
class Part {
    @Id UUID id;
    UUID originalId;
    int ordinal;
    String digest;

    static String digest(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException(ex);
        }
    }
}

interface Parts extends JpaRepository<Part, UUID> {
    Optional<Part> findByOriginalIdAndOrdinal(UUID id, int ordinal);

    List<Part> findByOriginalIdOrderByOrdinal(UUID id);

    long countByOriginalIdAndOrdinalGreaterThanEqual(UUID id, int min);
}
