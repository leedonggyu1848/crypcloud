package io.crypcloud.observability;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.media.StringSchema;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.stereotype.Component;

@Component
class WebReportContract implements OpenApiCustomizer {
    @Override
    public void customise(OpenAPI api) {
        var first = new StringSchema();
        for (var step : WebReports.Step.values()) {
            if (step != WebReports.Step.FFMPEG_RECOVERED) first.addEnumItem(step.name());
        }
        api.getComponents().getSchemas().get("OperationReport").addProperty("first", first);
    }
}
