package io.crypcloud.security;

import io.crypcloud.account.Accounts;
import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
final class Attempts {
    private final Clock clock;
    private final long window;
    private final int perSource;
    private final int perLogin;
    private final Map<String, Bucket> buckets = new HashMap<>();
    private long cleanup;

    private static final class Bucket {
        final long end;
        int count;

        Bucket(long end) {
            this.end = end;
        }
    }

    Attempts(
            Clock clock,
            @Value("${AUTH_WINDOW_SECONDS:300}") int seconds,
            @Value("${AUTH_SOURCE_LIMIT:40}") int source,
            @Value("${AUTH_LOGIN_LIMIT:8}") int login) {
        if (seconds < 1 || source < 1 || login < 1)
            throw new IllegalArgumentException("Positive auth limits required");
        this.clock = clock;
        window = seconds * 1000L;
        perSource = source;
        perLogin = login;
    }

    record Ticket(long retry, Runnable success) {}

    synchronized Ticket reserve(boolean signup, String address, String login) {
        long now = clock.millis();
        if (now >= cleanup) {
            buckets.values().removeIf(b -> b.end <= now);
            cleanup = now + window;
        }
        String prefix = (signup ? "signup" : "login") + "/ip/" + address;
        var source = bucket(prefix, now);
        if (source.count >= perSource) return blocked(source, now);
        String name = Accounts.normalize(login);
        // A single source must not exhaust another source's retries for the same login.
        var identity = bucket(prefix + "/id/" + (name.length() > 32 ? "<invalid>" : name), now);
        if (identity.count >= perLogin) return blocked(identity, now);
        source.count++;
        identity.count++;
        return new Ticket(0, () -> release(source, identity));
    }

    private synchronized void release(Bucket source, Bucket identity) {
        source.count--;
        identity.count--;
    }

    private Ticket blocked(Bucket b, long now) {
        return new Ticket((b.end - now + 999) / 1000, () -> {});
    }

    private Bucket bucket(String key, long now) {
        return buckets.compute(
                key, (k, b) -> b == null || b.end <= now ? new Bucket(now + window) : b);
    }
}
