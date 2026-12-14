package io.crypcloud.observability;

import io.crypcloud.observability.Events.Result;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.IntSupplier;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

@Component
public class Telemetry {
    public enum Terminal {
        PUBLISHED,
        USER,
        CONFLICT,
        EXPIRED
    }

    public enum StorageAction {
        READ,
        WRITE,
        DELETE
    }

    private final Events events;
    private final MeterRegistry meters;

    Telemetry(Events events, MeterRegistry meters) {
        this.events = events;
        this.meters = meters;
        meters.counter("usage.write.failures");
        for (Terminal terminal : Terminal.values())
            meters.counter("upload.terminal", "result", terminal.name().toLowerCase(Locale.ROOT));
    }

    private static void committed(Runnable task) {
        TransactionSynchronizationManager.registerSynchronization(
                new TransactionSynchronization() {
                    @Override
                    public void afterCompletion(int status) {
                        if (status == STATUS_COMMITTED) task.run();
                    }
                });
    }

    public void library(Enum<?> kind, int files, int folders) {
        committed(
                () ->
                        events.emit(
                                "library.changed",
                                Result.success(),
                                Map.of("kind", kind.name(), "files", files, "folders", folders),
                                null));
    }

    public void upload(UUID id, Terminal terminal, boolean replacement, boolean encrypted) {
        String name = terminal.name().toLowerCase(Locale.ROOT);
        String operation = id == null ? null : Context.compact(id);
        committed(
                () -> {
                    meters.counter("upload.terminal", "result", name).increment();
                    if (terminal == Terminal.PUBLISHED)
                        events.emit(
                                "upload.published",
                                Result.success(),
                                Map.of(
                                        "kind",
                                        replacement ? "replacement" : "new",
                                        "mode",
                                        encrypted ? "encrypted" : "plain"),
                                null,
                                operation);
                    else
                        events.emit(
                                "upload.closed",
                                new Result(
                                        terminal == Terminal.USER ? "cancelled" : "rejected",
                                        "upload." + name,
                                        null,
                                        null),
                                Map.of("reason", name),
                                null,
                                operation);
                });
    }

    public void usageFailure(boolean download) {
        meters.counter("usage.write.failures").increment();
        events.emit(
                "usage.write_failed",
                new Result("deferred", "usage.unavailable", null, null),
                Map.of("action", download ? "download" : "activity"),
                null);
    }

    public void cleanupFailed() {
        events.emit(
                "cleanup.finished",
                Result.failure("cleanup.failed", "worker", "CleanupSchedule.run"),
                Map.of(),
                null);
    }

    public void cleanup(int deleted, int deferred) {
        meters.counter("cleanup.deferred").increment(deferred);
        events.emit(
                "cleanup.finished",
                deferred == 0
                        ? Result.success()
                        : new Result("partial", "cleanup.deferred", null, null),
                Map.of("deleted", deleted, "deferred", deferred),
                null);
    }

    public void storage(boolean local, StorageAction action, boolean success, long nanos) {
        var backend = local ? "local" : "s3";
        var name = action.name().toLowerCase(Locale.ROOT);
        meters.timer(
                        "storage.duration",
                        "backend",
                        backend,
                        "action",
                        name,
                        "outcome",
                        success ? "success" : "failed")
                .record(nanos, TimeUnit.NANOSECONDS);
        if (!success)
            events.emit(
                    "storage.completed",
                    new Result("failed", "storage." + name, null, null),
                    Map.of("backend", backend, "action", name),
                    TimeUnit.NANOSECONDS.toMillis(nanos));
    }

    public void queue(IntSupplier depth) {
        io.micrometer.core.instrument.Gauge.builder(
                        "encoding.queue.depth", depth, IntSupplier::getAsInt)
                .strongReference(true)
                .register(meters);
    }

    public void encoding(
            String state,
            boolean rendition,
            int requested,
            int completed,
            long wait,
            long elapsed) {
        meters.timer("encoding.wait").record(wait, TimeUnit.NANOSECONDS);
        var result =
                switch (state) {
                    case "done" -> Result.success();
                    case "cancelled" -> new Result("cancelled", "encoding.cancelled", null, null);
                    default ->
                            new Result(
                                    completed == 0 ? "failed" : "partial",
                                    "encoding.failed",
                                    "encoder",
                                    rendition ? "ServerEncoder.convert" : "ServerEncoder.encode");
                };
        meters.counter("encoding.jobs", "outcome", result.outcome()).increment();
        events.emit(
                "encoding.finished",
                result,
                Map.of("requested", requested, "completed", completed, "state", state),
                TimeUnit.NANOSECONDS.toMillis(elapsed));
    }
}
