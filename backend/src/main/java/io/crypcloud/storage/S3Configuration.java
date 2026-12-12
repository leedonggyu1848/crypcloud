package io.crypcloud.storage;

import java.net.URI;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.services.s3.S3Client;

@Configuration
@ConditionalOnProperty(name = "cloud.storage", havingValue = "s3")
class S3Configuration {
    @Bean
    S3Client s3(@Value("${S3_ENDPOINT:}") String endpoint) {
        var builder = S3Client.builder();
        if (!endpoint.isBlank()) {
            // Compatible endpoints may store AWS chunk signatures as part of the object.
            builder.endpointOverride(URI.create(endpoint))
                    .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                    .serviceConfiguration(
                            software.amazon.awssdk.services.s3.S3Configuration.builder()
                                    .pathStyleAccessEnabled(true)
                                    .chunkedEncodingEnabled(false)
                                    .build());
        }
        return builder.build();
    }

    @Bean
    ObjectStore store(S3Client client, @Value("${S3_BUCKET}") String bucket) {
        return new ObjectStore() {
            private String key(UUID id) {
                return "crypcloud/" + id;
            }

            @Override
            public void put(UUID id, byte[] bytes) {
                client.putObject(
                        req -> req.bucket(bucket).key(key(id)).ifNoneMatch("*"),
                        RequestBody.fromBytes(bytes));
            }

            @Override
            public byte[] get(UUID id) {
                return client.getObjectAsBytes(req -> req.bucket(bucket).key(key(id)))
                        .asByteArray();
            }

            @Override
            public void delete(UUID id) {
                client.deleteObject(req -> req.bucket(bucket).key(key(id)));
            }
        };
    }
}
