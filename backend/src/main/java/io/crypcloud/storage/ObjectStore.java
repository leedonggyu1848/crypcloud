package io.crypcloud.storage;

import java.util.UUID;

/** Only server-issued IDs cross the storage boundary. Parts are bounded by the upload contract. */
public interface ObjectStore {
    void put(UUID id, byte[] bytes);

    byte[] get(UUID id);

    void delete(UUID id);

    default void deleteBatch(java.util.List<UUID> ids) {
        ids.forEach(this::delete);
    }
}
