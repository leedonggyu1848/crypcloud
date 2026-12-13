package io.crypcloud.transfer.command;

import java.util.UUID;

record Ticket(UUID id, UUID entryId, int count) {}
