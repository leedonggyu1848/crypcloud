package io.crypcloud.security;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.Operation;
import io.swagger.v3.oas.models.PathItem;
import io.swagger.v3.oas.models.headers.Header;
import io.swagger.v3.oas.models.media.Content;
import io.swagger.v3.oas.models.media.MediaType;
import io.swagger.v3.oas.models.media.ObjectSchema;
import io.swagger.v3.oas.models.media.StringSchema;
import io.swagger.v3.oas.models.parameters.RequestBody;
import io.swagger.v3.oas.models.responses.ApiResponse;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.stereotype.Component;

// Login and logout are handled by filters, outside Spring MVC's controller discovery.
@Component
class SessionContract implements OpenApiCustomizer {
    @Override
    public void customise(OpenAPI api) {
        var form =
                new ObjectSchema()
                        .addProperty("username", new StringSchema())
                        .addProperty("password", new StringSchema().format("password"))
                        .addRequiredItem("username")
                        .addRequiredItem("password");
        var body =
                new RequestBody()
                        .required(true)
                        .content(
                                new Content()
                                        .addMediaType(
                                                "application/x-www-form-urlencoded",
                                                new MediaType().schema(form)));
        var login = operation("login").requestBody(body);
        login.getResponses()
                .addApiResponse("401", new ApiResponse().description("Invalid credentials"));
        api.path("/api/login", new PathItem().post(login));
        api.path("/api/logout", new PathItem().post(operation("logout")));
        limit(login);
        limit(api.getPaths().get("/api/signup").getPost());
    }

    private void limit(Operation op) {
        op.getResponses()
                .addApiResponse(
                        "429",
                        new ApiResponse()
                                .description("Too many attempts")
                                .addHeaderObject(
                                        "Retry-After",
                                        new Header()
                                                .description("Seconds until retry")
                                                .schema(new StringSchema())));
    }

    private Operation operation(String id) {
        return new Operation()
                .operationId(id)
                .description("Send the session CSRF token in X-CSRF-TOKEN")
                .responses(
                        new io.swagger.v3.oas.models.responses.ApiResponses()
                                .addApiResponse("204", new ApiResponse().description("Success"))
                                .addApiResponse(
                                        "403",
                                        new ApiResponse()
                                                .description("Invalid CSRF token or session")));
    }
}
