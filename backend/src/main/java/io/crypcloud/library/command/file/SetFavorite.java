package io.crypcloud.library.command.file;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.command.CommandPipeline;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class SetFavorite {
    private final CommandPipeline pipeline;

    SetFavorite(CommandPipeline pipeline) {
        this.pipeline = pipeline;
    }

    private record Favorite(long revision, boolean enabled) {}

    public void execute(UUID id, long revision, boolean enabled) {
        pipeline.entry(
                id,
                new Favorite(revision, enabled),
                (command, item) -> {
                    item.checkEditable(command.revision());
                    var changed =
                            item.favorite(command.enabled()) ? List.of(item.id()) : List.<UUID>of();
                    return new CommandPipeline.Result<Void>(
                            null,
                            new LibraryEvent(
                                    item.ownerId(),
                                    LibraryEvent.Kind.FAVORITE_CHANGED,
                                    changed,
                                    List.of()));
                });
    }
}
