package io.crypcloud.library.projection;

import io.crypcloud.library.LibraryEvent;
import io.crypcloud.observability.Telemetry;
import java.util.List;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

@Component
record ActivityProjection(Telemetry telemetry) implements LibraryProjection {
    @Override
    public void apply(List<LibraryEvent> events) {
        events.stream()
                .filter(e -> e.kind() != LibraryEvent.Kind.PUBLISHED)
                .collect(Collectors.groupingBy(LibraryEvent::kind))
                .forEach(
                        (kind, batch) ->
                                telemetry.library(
                                        kind,
                                        Math.toIntExact(
                                                batch.stream()
                                                        .flatMap(e -> e.files().stream())
                                                        .distinct()
                                                        .count()),
                                        Math.toIntExact(
                                                batch.stream()
                                                        .flatMap(e -> e.folders().stream())
                                                        .distinct()
                                                        .count())));
    }
}
