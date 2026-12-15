package io.crypcloud.transfer.domain;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.domain.Failure;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public final class PlaybackHeights {
    private PlaybackHeights() {}

    public static final int DEFAULT = 0;
    public static final Set<Integer> SUPPORTED = Set.of(360, 720, 1080);
    public static final int MAX_COPIES = SUPPORTED.size() + 1;

    public static boolean isStored(Integer height) {
        return height == null || SUPPORTED.contains(height);
    }

    public static boolean isRequested(Integer height) {
        return height != null && (height == DEFAULT || SUPPORTED.contains(height));
    }

    public static Integer stored(int height) {
        if (height == DEFAULT) return null;
        require(SUPPORTED.contains(height));
        return height;
    }

    public static void requireRequested(List<Integer> heights) {
        if (heights == null) throw new Failure(Failure.Reason.CONFLICT);
        require(!heights.isEmpty() && heights.size() <= MAX_COPIES);
        require(new HashSet<>(heights).size() == heights.size());
        for (Integer height : heights) {
            require(isRequested(height));
        }
    }
}
