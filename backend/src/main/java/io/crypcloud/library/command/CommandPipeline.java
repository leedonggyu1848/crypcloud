package io.crypcloud.library.command;

import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.library.domain.Entry;
import io.crypcloud.library.persistence.Entries;
import io.crypcloud.vault.CurrentOwner;
import io.crypcloud.vault.command.Vaults;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@UserAccess
@Transactional
public class CommandPipeline {
    private final Vaults vaults;
    private final Entries entries;
    private final LibraryEvents events;

    CommandPipeline(Vaults vaults, Entries entries, LibraryEvents events) {
        this.vaults = vaults;
        this.entries = entries;
        this.events = events;
    }

    @FunctionalInterface
    public interface CommandHandler<C, L, R> {
        Result<R> handle(C command, L locked);
    }

    public record Result<R>(R value, LibraryEvent event) {}

    public <C, R> R vault(C command, CommandHandler<C, Vaults.Locked, R> handler) {
        return finish(handler.handle(command, vaults.lock()));
    }

    public <C, R> R entry(UUID id, C command, CommandHandler<C, Entry, R> handler) {
        var locked =
                entries.findLockedByIdAndOwnerId(id, CurrentOwner.id())
                        .orElseThrow(Failure::missing);
        return finish(handler.handle(command, locked));
    }

    private <R> R finish(Result<R> result) {
        events.collect(result.event());
        return result.value();
    }
}
