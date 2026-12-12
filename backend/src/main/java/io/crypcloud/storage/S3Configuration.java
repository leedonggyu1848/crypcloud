package io.crypcloud.storage;

import java.net.URI;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.*;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;

@Configuration
@ConditionalOnProperty(name="cloud.storage", havingValue="s3")
class S3Configuration {
    @Bean
    S3Client s3(@Value("${S3_ENDPOINT:}") String endpoint) {
        var builder = S3Client.builder();
        if (!endpoint.isBlank()) builder.endpointOverride(URI.create(endpoint)).forcePathStyle(true);
        return builder.build();
    }

    @Bean
    ObjectStore store(S3Client client, @Value("${S3_BUCKET}") String bucket) {
        return new ObjectStore() {
            private String key(UUID id) { return "crypcloud/" + id; }

            @Override public void put(UUID id, byte[] bytes) {
                client.putObject(req -> req.bucket(bucket).key(key(id)).ifNoneMatch("*"), RequestBody.fromBytes(bytes));
            }

            @Override public byte[] get(UUID id) {
                return client.getObjectAsBytes(req -> req.bucket(bucket).key(key(id))).asByteArray();
            }

            @Override public void delete(UUID id) {
                client.deleteObject(req -> req.bucket(bucket).key(key(id)));
            }
        };
    }
}
