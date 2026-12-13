package io.crypcloud.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class AttemptsTest {
    @Test
    void independentWindows() {
        var clock = mock(Clock.class);
        var limits = new Attempts(clock, 10, 2, 1);
        var ticket = limits.reserve(false, "a", " Name ");
        assertThat(ticket.retry()).isZero();
        assertThat(limits.reserve(false, "a", "name").retry()).isEqualTo(10);
        assertThat(limits.reserve(false, "b", "name").retry()).isZero();
        assertThat(limits.reserve(true, "a", "name").retry()).isZero();
        assertThat(limits.reserve(true, "a", " NAME ").retry()).isEqualTo(10);
        assertThat(limits.reserve(true, "b", "name").retry()).isZero();
        ticket.success().run();
        assertThat(limits.reserve(false, "a", "name").retry()).isZero();
        assertThat(limits.reserve(false, "a", "next").retry()).isZero();
        when(clock.millis()).thenReturn(9999L);
        assertThat(limits.reserve(false, "a", "other").retry()).isOne();
        when(clock.millis()).thenReturn(10000L);
        assertThat(
                        IntStream.range(0, 20)
                                .parallel()
                                .filter(i -> limits.reserve(false, "a", "name").retry() == 0)
                                .count())
                .isOne();
    }
}
