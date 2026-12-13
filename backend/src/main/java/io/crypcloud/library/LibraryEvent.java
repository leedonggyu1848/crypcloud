package io.crypcloud.library;

import java.util.List;
import java.util.UUID;

public record LibraryEvent(String owner, Kind kind, List<UUID> files, List<UUID> folders) {
    public enum Kind {
        MOVED,
        EDITED,
        FAVORITE_CHANGED,
        FOLDER_SAVED,
        TRASHED,
        RESTORED,
        PURGED,
        PUBLISHED,
        VERSION_RESTORED,
        PLAYBACK_PUBLISHED,
        PLAYBACK_REMOVED,
        THUMBNAIL_ATTACHED
    }

    public LibraryEvent {
        files = List.copyOf(files);
        folders = List.copyOf(folders);
    }

    public static LibraryEvent file(String owner, Kind kind, UUID id) {
        return new LibraryEvent(owner, kind, List.of(id), List.of());
    }
}
