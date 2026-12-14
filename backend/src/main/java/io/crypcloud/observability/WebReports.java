package io.crypcloud.observability;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
class WebReports {
    private final Events events;
    private final boolean enabled;
    private final ObjectMapper mapper =
            new ObjectMapper()
                    .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .enable(
                            com.fasterxml.jackson.core.JsonParser.Feature
                                    .STRICT_DUPLICATE_DETECTION);

    WebReports(Events events, @Value("${WEB_DIAGNOSTICS:false}") boolean enabled) {
        this.events = events;
        this.enabled = enabled;
    }

    enum Site {
        RENDER,
        PROMISE,
        SCRIPT,
        WORKER,
        VERIFY_PART,
        PLAYBACK
    }

    record Report(int v, Site site) {}

    @PostMapping(value = "/api/telemetry", consumes = "application/json")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @io.swagger.v3.oas.annotations.parameters.RequestBody(
            required = true,
            content = @Content(schema = @Schema(implementation = Report.class)))
    void reportFailure(HttpServletRequest request) throws IOException {
        if (!enabled) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (!limit(request.getSession()).allow())
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        var input = request.getInputStream().readNBytes(1025);
        if (input.length > 1024) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        var site = site(input);
        String stage =
                switch (site) {
                    case VERIFY_PART -> "download";
                    case WORKER -> "worker";
                    case PLAYBACK -> "playback";
                    default -> "ui";
                };
        events.emit(
                "web.failure",
                Events.Result.failure("web." + stage, "client", site.name()),
                Map.of("stage", stage, "site", site.name()),
                null);
    }

    private Site site(byte[] input) throws IOException {
        try {
            var tree = mapper.readTree(input);
            if (tree.size() != 2
                    || !tree.path("v").isInt()
                    || tree.path("v").intValue() != 1
                    || !tree.path("site").isTextual())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            return Site.valueOf(tree.path("site").textValue());
        } catch (com.fasterxml.jackson.core.JsonProcessingException
                | IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, null, invalid);
        }
    }

    private synchronized RequestLog.Window limit(HttpSession session) {
        String key = WebReports.class.getName();
        if (session.getAttribute(key) instanceof RequestLog.Window window) return window;
        var window = new RequestLog.Window();
        session.setAttribute(key, window);
        return window;
    }
}
