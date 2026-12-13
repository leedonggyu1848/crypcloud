package io.crypcloud.domain;

import java.util.List;
import java.util.stream.IntStream;
import java.util.stream.Stream;

public final class Batches {
    private Batches() {}

    public static <T> Stream<List<T>> of(List<T> items) {
        int size = 500;
        return IntStream.iterate(0, i -> i < items.size(), i -> i + size)
                .mapToObj(i -> items.subList(i, Math.min(i + size, items.size())));
    }
}
