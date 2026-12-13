package io.crypcloud.library.projection;

import io.crypcloud.library.LibraryEvent;
import java.util.List;

public interface LibraryProjection {
    void apply(List<LibraryEvent> events);
}
