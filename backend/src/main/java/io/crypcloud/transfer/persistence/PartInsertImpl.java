package io.crypcloud.transfer.persistence;

import io.crypcloud.transfer.domain.Part;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

@Repository
class PartInsertImpl implements PartInsert {
    private final EntityManager entities;

    PartInsertImpl(EntityManager entities) {
        this.entities = entities;
    }

    @Override
    public void insert(Part part) {
        entities.persist(part);
    }
}
