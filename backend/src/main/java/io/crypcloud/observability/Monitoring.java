package io.crypcloud.observability;

import com.sun.net.httpserver.HttpServer;
import io.micrometer.prometheusmetrics.PrometheusConfig;
import io.micrometer.prometheusmetrics.PrometheusMeterRegistry;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
class Monitoring {
    @Bean
    PrometheusMeterRegistry registry() {
        return new PrometheusMeterRegistry(PrometheusConfig.DEFAULT);
    }

    @Bean
    @ConditionalOnProperty(name = "METRICS_ENABLED", havingValue = "true")
    Listener listener(
            PrometheusMeterRegistry registry,
            @Value("${METRICS_BIND:127.0.0.1}") String address,
            @Value("${METRICS_PORT:9091}") int port)
            throws IOException {
        var server = HttpServer.create(new InetSocketAddress(address, port), 8);
        server.createContext(
                "/metrics",
                exchange -> {
                    try (exchange) {
                        if (!"GET".equals(exchange.getRequestMethod())
                                || !"/metrics".equals(exchange.getRequestURI().getPath())) {
                            exchange.sendResponseHeaders(404, -1);
                            return;
                        }
                        byte[] data = registry.scrape().getBytes(StandardCharsets.UTF_8);
                        exchange.getResponseHeaders()
                                .set("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
                        exchange.sendResponseHeaders(200, data.length);
                        exchange.getResponseBody().write(data);
                    }
                });
        server.start();
        return new Listener(server);
    }

    record Listener(HttpServer server) implements AutoCloseable {
        @Override
        public void close() {
            server.stop(0);
        }
    }
}
