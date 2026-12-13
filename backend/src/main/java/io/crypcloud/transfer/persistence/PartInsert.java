package io.crypcloud.transfer.persistence;

import io.crypcloud.transfer.domain.Part;

interface PartInsert {
    void insert(Part part);
}
