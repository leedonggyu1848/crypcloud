package io.crypcloud.transfer.command;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.library.LibraryEvents;
import io.crypcloud.observability.Telemetry;
import io.crypcloud.transfer.domain.Original;
import io.crypcloud.vault.Mode;
import org.springframework.stereotype.Component;

@Component
record UploadEvents(LibraryEvents events, Telemetry telemetry) {
    void playback(Original o) {
        events.collect(
                LibraryEvent.file(o.ownerId(), LibraryEvent.Kind.PLAYBACK_PUBLISHED, o.entryId()));
    }

    void finish(Original o, Telemetry.Terminal result, boolean replacement) {
        if (o.sourceId() == null)
            telemetry.upload(o.operationId(), result, replacement, o.mode() == Mode.ENCRYPTED);
    }
}
