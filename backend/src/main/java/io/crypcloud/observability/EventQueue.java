package io.crypcloud.observability;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ArrayBlockingQueue;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
class EventQueue {
    private final ArrayBlockingQueue<Object> pending = new ArrayBlockingQueue<>(2048);
    private final ObjectMapper mapper = new ObjectMapper();
    private final MeterRegistry meters;
    private final Thread writer;
    private volatile boolean running = true;

    EventQueue(MeterRegistry meters) {
        this.meters = meters;
        for (String reason : java.util.List.of("capacity", "size", "serialization"))
            meters.counter("telemetry.dropped", "reason", reason);
        meters.gauge("telemetry.queue.depth", pending, ArrayBlockingQueue::size);
        writer = Thread.ofPlatform().name("event-writer").daemon().start(this::drain);
    }

    synchronized void offer(Object event, boolean priority) {
        if (!running || (!priority && pending.remainingCapacity() <= 256) || !pending.offer(event))
            dropped("capacity");
    }

    private void dropped(String reason) {
        meters.counter("telemetry.dropped", "reason", reason).increment();
    }

    private void drain() {
        while (running || !pending.isEmpty()) {
            try {
                var event = pending.poll(250, java.util.concurrent.TimeUnit.MILLISECONDS);
                if (event != null) write(event);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private void write(Object event) {
        try {
            var json = mapper.writeValueAsBytes(event);
            if (json.length > 4096) dropped("size");
            else
                LoggerFactory.getLogger("crypcloud.events")
                        .info(new String(json, StandardCharsets.UTF_8));
        } catch (JsonProcessingException invalid) {
            dropped("serialization");
        }
    }

    @PreDestroy
    void close() throws InterruptedException {
        running = false;
        writer.join(1500);
    }
}
