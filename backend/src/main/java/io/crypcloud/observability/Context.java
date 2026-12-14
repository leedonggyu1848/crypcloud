package io.crypcloud.observability;

import java.util.UUID;
import org.slf4j.MDC;

public final class Context {
    private Context() {}

    static String id() {
        return compact(UUID.randomUUID());
    }

    static String compact(UUID id) {
        return id.toString().replace("-", "");
    }

    public static void operation(UUID id) {
        if (id != null && MDC.get("request_id") != null) MDC.put("operation_id", compact(id));
    }

    public static void worker(UUID operation, Runnable work) {
        var previous = MDC.getCopyOfContextMap();
        try {
            MDC.clear();
            MDC.put("operation_id", compact(operation));
            work.run();
        } finally {
            restore(previous);
        }
    }

    static void restore(java.util.Map<String, String> previous) {
        if (previous == null) MDC.clear();
        else MDC.setContextMap(previous);
    }
}
