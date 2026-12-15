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

    enum Step {
        FILE_READ,
        DOWNLOAD,
        VERIFY_PART,
        MANIFEST,
        DECRYPT,
        PADDING,
        ENCRYPT,
        UPLOAD,
        PUBLISH,
        ANALYZE,
        VIDEO_WORKER,
        CRYPTO_WORKER,
        WEBCODECS_MISSING,
        DECODE_UNSUPPORTED,
        AVC_UNSUPPORTED,
        AAC_UNSUPPORTED,
        CONVERSION_SETUP,
        CONVERSION_RUN,
        REMUX,
        SEGMENT_SIZE,
        SEGMENT_TIME,
        FFMPEG_LOAD,
        FFMPEG_MEMORY,
        FFMPEG_RUN,
        FFMPEG_OUTPUT,
        COPY_RESERVE,
        COPY_ENCRYPT,
        COPY_UPLOAD,
        COPY_PUBLISH,
        COPY,
        RANGE,
        SERVICE_WORKER,
        MEDIA_SOURCE,
        HLS_INIT,
        DASH_INIT,
        SEGMENT_LOAD,
        PLAYBACK,
        SEEK,
        FFMPEG_RECOVERED
    }

    @Schema(additionalProperties = Schema.AdditionalPropertiesValue.FALSE)
    record Report(
            @Schema(minimum = "1", maximum = "1", requiredMode = Schema.RequiredMode.REQUIRED)
                    int v,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) Site site) {}

    @Schema(additionalProperties = Schema.AdditionalPropertiesValue.FALSE)
    record OperationReport(
            @Schema(minimum = "2", maximum = "2", requiredMode = Schema.RequiredMode.REQUIRED)
                    int v,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) Step first,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED) Step site) {}

    @PostMapping(value = "/api/telemetry", consumes = "application/json")
    @ResponseStatus(HttpStatus.ACCEPTED)
    @io.swagger.v3.oas.annotations.parameters.RequestBody(
            required = true,
            content = @Content(schema = @Schema(oneOf = {Report.class, OperationReport.class})))
    void reportFailure(HttpServletRequest request) throws IOException {
        if (!enabled) throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        if (!limit(request.getSession()).allow())
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        var input = request.getInputStream().readNBytes(1025);
        if (input.length > 1024) throw new ResponseStatusException(HttpStatus.PAYLOAD_TOO_LARGE);
        parse(input);
    }

    private void parse(byte[] input) throws IOException {
        try {
            var tree = mapper.readTree(input);
            if (!tree.path("v").isInt() || !tree.path("site").isTextual())
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            int version = tree.path("v").intValue();
            String site = tree.path("site").textValue();
            if (version == 1 && tree.size() == 2) {
                legacy(Site.valueOf(site));
            } else if (version == 2 && tree.size() == 3 && tree.path("first").isTextual()) {
                operation(Step.valueOf(tree.path("first").textValue()), Step.valueOf(site));
            } else {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
            }
        } catch (com.fasterxml.jackson.core.JsonProcessingException
                | IllegalArgumentException invalid) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, null, invalid);
        }
    }

    private void operation(Step first, Step site) {
        if (first == Step.FFMPEG_RECOVERED)
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        boolean recovered = site == Step.FFMPEG_RECOVERED;
        events.emit(
                recovered ? "web.recovered" : "web.failure",
                recovered
                        ? Events.Result.success()
                        : Events.Result.failure("web.operation", "client", site.name()),
                Map.of("first", first.name(), "site", site.name()),
                null,
                null);
    }

    private void legacy(Site site) {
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

    private synchronized RequestLog.Window limit(HttpSession session) {
        String key = WebReports.class.getName();
        if (session.getAttribute(key) instanceof RequestLog.Window window) return window;
        var window = new RequestLog.Window();
        session.setAttribute(key, window);
        return window;
    }
}
