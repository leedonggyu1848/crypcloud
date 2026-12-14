package io.crypcloud.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

class S3BatchTest {
    @Test
    void roundTripAndPartialDelete() throws java.io.IOException {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        var body = new AtomicReference<byte[]>();
        var response = new AtomicReference<>("<DeleteResult/>");
        server.createContext(
                "/",
                exchange -> {
                    try (exchange) {
                        String method = exchange.getRequestMethod();
                        if (method.equals("GET")) {
                            exchange.sendResponseHeaders(200, body.get().length);
                            exchange.getResponseBody().write(body.get());
                            return;
                        }
                        body.set(exchange.getRequestBody().readAllBytes());
                        if (method.equals("POST")) {
                            var xml = response.get().getBytes(StandardCharsets.UTF_8);
                            exchange.sendResponseHeaders(200, xml.length);
                            exchange.getResponseBody().write(xml);
                        } else exchange.sendResponseHeaders(200, -1);
                    }
                });
        server.start();
        var config = new S3Configuration();
        var env =
                new MockEnvironment()
                        .withProperty("AWS_REGION", "us-east-1")
                        .withProperty("AWS_ACCESS_KEY_ID", "test")
                        .withProperty("AWS_SECRET_ACCESS_KEY", "test");
        try (var client = config.s3("http://127.0.0.1:" + server.getAddress().getPort(), env)) {
            var store =
                    config.store(
                            client,
                            "test-bucket",
                            org.mockito.Mockito.mock(io.crypcloud.observability.Telemetry.class));
            var ids = List.of(UUID.randomUUID(), UUID.randomUUID());
            byte[] data = {1, 2, 3};
            store.put(ids.getFirst(), data);
            assertThat(store.get(ids.getFirst())).isEqualTo(data);
            store.delete(ids.getFirst());
            store.deleteBatch(ids);
            assertThat(new String(body.get(), StandardCharsets.UTF_8))
                    .contains(ids.getFirst().toString(), ids.getLast().toString());
            response.set(
                    "<DeleteResult><Error><Key>part</Key><Code>InternalError</Code></Error></DeleteResult>");
            assertThatThrownBy(() -> store.deleteBatch(ids))
                    .isInstanceOf(IllegalStateException.class);
        } finally {
            server.stop(0);
        }
    }
}
