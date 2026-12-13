package io.crypcloud.transfer;

import java.util.UUID;

record Ticket(UUID id, UUID entryId, int count) {}
