package io.crypcloud.security;

import io.crypcloud.domain.Failure;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
class FailureAdvice {
    @ExceptionHandler(org.springframework.dao.OptimisticLockingFailureException.class)
    void stale(HttpServletResponse response) throws IOException {
        response.sendError(HttpStatus.CONFLICT.value());
    }

    @ExceptionHandler(Failure.class)
    void handle(Failure failure, HttpServletResponse response) throws IOException {
        var status =
                switch (failure.reason()) {
                    case INVALID -> HttpStatus.BAD_REQUEST;
                    case DENIED -> HttpStatus.FORBIDDEN;
                    case MISSING -> HttpStatus.NOT_FOUND;
                    case CONFLICT -> HttpStatus.CONFLICT;
                };
        response.sendError(status.value());
    }
}
