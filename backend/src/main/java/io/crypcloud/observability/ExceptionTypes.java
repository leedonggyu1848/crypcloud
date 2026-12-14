package io.crypcloud.observability;

import ch.qos.logback.classic.pattern.ThrowableHandlingConverter;
import ch.qos.logback.classic.spi.ILoggingEvent;
import java.util.StringJoiner;

/** Keep startup and framework failure types without printing exception messages or arguments. */
public final class ExceptionTypes extends ThrowableHandlingConverter {
    @Override
    public String convert(ILoggingEvent event) {
        var causes = new StringJoiner(" -> ");
        var cause = event.getThrowableProxy();
        for (int depth = 0; cause != null && depth < 16; depth++) {
            causes.add(cause.getClassName());
            cause = cause.getCause();
        }
        return causes.toString();
    }
}
