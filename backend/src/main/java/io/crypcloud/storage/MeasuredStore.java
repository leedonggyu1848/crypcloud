package io.crypcloud.storage;

import io.crypcloud.observability.Telemetry;
import io.crypcloud.observability.Telemetry.StorageAction;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

record MeasuredStore(ObjectStore delegate, Telemetry telemetry) implements ObjectStore {
    @Configuration
    @ConditionalOnProperty(name = "cloud.storage", havingValue = "local")
    static class Local {
        @Bean
        ObjectStore localStore(
                @Value("${cloud.directory}") java.nio.file.Path root, Telemetry telemetry)
                throws java.io.IOException {
            return new MeasuredStore(new LocalObjectStore(root), telemetry);
        }
    }

    private <T> T observe(StorageAction action, Supplier<T> operation) {
        long start = System.nanoTime();
        boolean success = false;
        try {
            T value = operation.get();
            success = true;
            return value;
        } finally {
            telemetry.storage(
                    delegate instanceof LocalObjectStore,
                    action,
                    success,
                    System.nanoTime() - start);
        }
    }

    @Override
    public byte[] get(UUID id) {
        return observe(StorageAction.READ, () -> delegate.get(id));
    }

    @Override
    public void put(UUID id, byte[] bytes) {
        observe(
                StorageAction.WRITE,
                () -> {
                    delegate.put(id, bytes);
                    return null;
                });
    }

    @Override
    public void delete(UUID id) {
        observe(
                StorageAction.DELETE,
                () -> {
                    delegate.delete(id);
                    return null;
                });
    }

    @Override
    public void deleteBatch(List<UUID> ids) {
        observe(
                StorageAction.DELETE,
                () -> {
                    delegate.deleteBatch(ids);
                    return null;
                });
    }
}
