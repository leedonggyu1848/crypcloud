package io.crypcloud.transfer.encoding;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.account.Identity;
import io.crypcloud.account.query.Accounts;
import io.crypcloud.domain.Failure;
import io.crypcloud.observability.Context;
import io.crypcloud.observability.Telemetry;
import io.crypcloud.transfer.command.ServerEncoder;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.vault.CurrentOwner;
import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.springframework.security.concurrent.DelegatingSecurityContextRunnable;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

@Service
@UserAccess
public class EncodingJobs {
    public record Status(UUID job, String state, double progress, List<Integer> completed) {
        public Status {
            completed = List.copyOf(completed);
        }
    }

    private final Map<UUID, Job> jobs = new HashMap<>();
    private final ThreadPoolExecutor pool =
            new ThreadPoolExecutor(
                    1,
                    1,
                    30,
                    TimeUnit.SECONDS,
                    new ArrayBlockingQueue<>(8),
                    Thread.ofPlatform().daemon().name("video-encoder").factory());
    private final ContentReader content;
    private final ServerEncoder encoder;
    private final Accounts accounts;
    private final Telemetry telemetry;

    EncodingJobs(
            ContentReader content, ServerEncoder encoder, Accounts accounts, Telemetry telemetry) {
        this.telemetry = telemetry;
        telemetry.queue(() -> pool.getQueue().size());
        this.content = content;
        this.encoder = encoder;
        this.accounts = accounts;
    }

    @PreDestroy
    void shutdown() {
        pool.shutdownNow();
    }

    public synchronized Status submit(UUID id, List<Integer> heights) {

        require(!heights.isEmpty() && heights.size() <= 4);
        require(new HashSet<>(heights).size() == heights.size());
        for (Integer height : heights) {
            require(height != null && Set.of(0, 360, 720, 1080).contains(height));
        }
        encoder.validate(id, heights);
        jobs.values().removeIf(j -> j.expires.isBefore(Instant.now()));
        var owner = CurrentOwner.id();
        require(jobs.values().stream().noneMatch(j -> j.owner.equals(owner) && j.running()));
        var identity = SecurityContextHolder.getContext().getAuthentication().getPrincipal();
        require(identity instanceof Identity);
        var job = new Job(id, owner, () -> accounts.current((Identity) identity));
        Context.operation(job.operation);
        try {
            pool.submit(
                    new DelegatingSecurityContextRunnable(
                            () ->
                                    Context.worker(
                                            job.operation, () -> run(job, List.copyOf(heights)))));
        } catch (RejectedExecutionException busy) {
            var conflict = new Failure(Failure.Reason.CONFLICT);
            conflict.initCause(busy);
            throw conflict;
        }
        jobs.put(job.id, job);
        return job.status();
    }

    private void run(Job job, List<Integer> heights) {

        long start = System.nanoTime();
        try {
            if (job.cancelled) return;

            encoder.encode(job, heights, i -> content.read(job.source, i));
        } finally {
            job.finish(heights.size());
            var result = job.status();
            telemetry.encoding(
                    result.state(),
                    job.renditionFailure,
                    heights.size(),
                    result.completed().size(),
                    start - job.created,
                    System.nanoTime() - start);
        }
    }

    public synchronized Status status(UUID source, UUID id) {
        return owned(source, id).status();
    }

    public synchronized void cancel(UUID source, UUID id) {
        owned(source, id).cancelled = true;
    }

    private Job owned(UUID source, UUID id) {
        var job = jobs.get(id);
        if (job == null || !job.owner.equals(CurrentOwner.id()) || !job.source.equals(source))
            throw Failure.missing();
        Context.operation(job.operation);
        return job;
    }

    public static final class Job {
        private final UUID operation = UUID.randomUUID();
        private final long created = System.nanoTime();
        public final UUID id = UUID.randomUUID();
        public final UUID source;
        final String owner;
        private volatile boolean cancelled;
        private boolean renditionFailure;

        public void failure(boolean rendition) {
            renditionFailure = rendition;
        }

        public void cancel() {
            cancelled = true;
        }

        private volatile Instant expires = Instant.MAX;
        private String state = "queued";
        private double progress;
        private final List<Integer> completed = new java.util.ArrayList<>();

        private final java.util.function.BooleanSupplier authorized;
        private Instant validateAt = Instant.MIN;

        Job(UUID source, String owner, java.util.function.BooleanSupplier authorized) {
            this.authorized = authorized;
            this.source = source;
            this.owner = owner;
        }

        public void check() {
            if (Instant.now().isAfter(validateAt)) {
                if (!authorized.getAsBoolean()) cancelled = true;
                validateAt = Instant.now().plusSeconds(5);
            }
            if (cancelled || Thread.currentThread().isInterrupted())
                throw new java.util.concurrent.CancellationException();
        }

        public synchronized void update(double fraction) {
            check();
            state = "running";
            progress = fraction;
        }

        public synchronized void published(int height) {
            completed.add(height);
        }

        synchronized Status status() {
            return new Status(id, state, progress, completed);
        }

        boolean running() {
            return Instant.MAX.equals(expires);
        }

        synchronized void finish(int total) {
            if (completed.size() == total) {
                state = "done";
                progress = 1;
            } else state = cancelled ? "cancelled" : "failed";
            expires = Instant.now().plusSeconds(3600);
        }
    }
}
