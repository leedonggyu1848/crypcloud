package io.crypcloud.storage;

import io.crypcloud.observability.Telemetry;
import java.net.URI;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;

@Configuration
@ConditionalOnProperty(name = "cloud.storage", havingValue = "s3")
class S3Configuration {
    @Bean
    S3Client s3(@Value("${S3_ENDPOINT:}") String endpoint, Environment env) {
        var builder = S3Client.builder();
        String region = env.getProperty("AWS_REGION", "");
        if (!region.isBlank()) {
            builder.region(Region.of(region));
        }
        String key = env.getProperty("AWS_ACCESS_KEY_ID", "");
        if (!key.isBlank() && System.getenv("AWS_ACCESS_KEY_ID") == null) {
            builder.credentialsProvider(
                    StaticCredentialsProvider.create(
                            AwsBasicCredentials.create(
                                    key, env.getRequiredProperty("AWS_SECRET_ACCESS_KEY"))));
        }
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
    ObjectStore store(S3Client client, @Value("${S3_BUCKET}") String bucket, Telemetry telemetry) {
        return new MeasuredStore(
                new ObjectStore() {
                    private String key(UUID id) {
                        return "crypcloud/" + id;
                    }

                    @Override
                    public void put(UUID id, byte[] bytes) {
                        client.putObject(
                                req -> req.bucket(bucket).key(key(id)).ifNoneMatch("*"),
                                RequestBody.fromContentProvider(
                                        () -> new java.io.ByteArrayInputStream(bytes),
                                        bytes.length,
                                        "application/octet-stream"));
                    }

                    @Override
                    public byte[] get(UUID id) {
                        return client.getObjectAsBytes(req -> req.bucket(bucket).key(key(id)))
                                .asByteArrayUnsafe();
                    }

                    @Override
                    public void deleteBatch(java.util.List<UUID> ids) {
                        var objects =
                                ids.stream()
                                        .map(
                                                id ->
                                                        software.amazon.awssdk.services.s3.model
                                                                .ObjectIdentifier.builder()
                                                                .key(key(id))
                                                                .build())
                                        .toList();
                        var result =
                                client.deleteObjects(
                                        request ->
                                                request.bucket(bucket)
                                                        .delete(
                                                                batch ->
                                                                        batch.objects(objects)
                                                                                .quiet(true)));
                        if (result.hasErrors())
                            throw new IllegalStateException("Object deletion incomplete");
                    }

                    @Override
                    public void delete(UUID id) {
                        client.deleteObject(req -> req.bucket(bucket).key(key(id)));
                    }
                },
                telemetry);
    }
}
