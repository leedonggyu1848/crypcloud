package io.crypcloud.storage;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "cloud.storage", havingValue = "local")
final class LocalObjectStore implements ObjectStore {
    private final Path root;

    LocalObjectStore(@Value("${cloud.directory}") Path root) throws IOException {
        this.root = Files.createDirectories(root);
    }

    @Override
    public void put(UUID id, byte[] bytes) {
        try {
            Files.write(root.resolve(id.toString()), bytes, StandardOpenOption.CREATE_NEW);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public byte[] get(UUID id) {
        try {
            return Files.readAllBytes(root.resolve(id.toString()));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public void delete(UUID id) {
        try {
            Files.deleteIfExists(root.resolve(id.toString()));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
