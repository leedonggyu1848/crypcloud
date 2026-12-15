package io.crypcloud.security;

import io.crypcloud.access.Role;
import io.crypcloud.account.Identity;
import io.crypcloud.account.command.AccountCommands;
import io.crypcloud.account.command.Activity;
import io.crypcloud.account.query.Accounts;
import io.crypcloud.observability.Telemetry;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.header.HeaderWriter;
import org.springframework.security.web.header.writers.ContentSecurityPolicyHeaderWriter;

@Configuration
@EnableMethodSecurity
class SecurityConfiguration {
    @Bean
    java.time.Clock clock() {
        return java.time.Clock.systemUTC();
    }

    @Bean
    org.springframework.security.crypto.password.PasswordEncoder encoder() {
        return PasswordEncoderFactories.createDelegatingPasswordEncoder();
    }

    @Bean
    DaoAuthenticationProvider authenticationProvider(
            Accounts accounts,
            org.springframework.security.crypto.password.PasswordEncoder encoder) {
        var provider = new DaoAuthenticationProvider(accounts);
        provider.setPasswordEncoder(encoder);
        provider.setAlwaysPerformAdditionalChecksOnUser(true);
        return provider;
    }

    @Bean
    SecurityFilterChain api(
            HttpSecurity http,
            AccountCommands commands,
            Accounts accounts,
            Attempts attempts,
            Activity activity,
            Telemetry telemetry)
            throws Exception {
        filters(http, accounts, attempts, activity, telemetry);
        return http.authorizeHttpRequests(
                        auth ->
                                auth.dispatcherTypeMatchers(jakarta.servlet.DispatcherType.ERROR)
                                        .permitAll()
                                        .requestMatchers(
                                                HttpMethod.GET,
                                                "/",
                                                "/index.html",
                                                "/stream-worker.js",
                                                "/assets/**",
                                                "/api/session")
                                        .permitAll()
                                        .requestMatchers(HttpMethod.POST, "/api/signup")
                                        .anonymous()
                                        .requestMatchers("/api/admin/**")
                                        .hasRole(Role.ADMIN.name())
                                        .requestMatchers("/api/**", "/v3/api-docs/**")
                                        .hasRole(Role.USER.name())
                                        .anyRequest()
                                        .denyAll())
                .exceptionHandling(
                        errors ->
                                errors.authenticationEntryPoint(
                                        new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
                .formLogin(
                        form ->
                                form.loginProcessingUrl("/api/login")
                                        .successHandler(loginHandler(commands))
                                        .failureHandler(
                                                (req, res, e) ->
                                                        res.setStatus(
                                                                HttpServletResponse
                                                                        .SC_UNAUTHORIZED))
                                        .permitAll())
                .logout(
                        logout ->
                                logout.logoutUrl("/api/logout")
                                        .deleteCookies("JSESSIONID")
                                        .logoutSuccessHandler(
                                                (req, res, a) ->
                                                        res.setStatus(
                                                                HttpServletResponse.SC_NO_CONTENT)))
                .requestCache(cache -> cache.disable())
                .headers(headers -> headers.addHeaderWriter(contentPolicy()))
                .build();
    }

    private HeaderWriter contentPolicy() {
        String policy =
                "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' blob: data:; media-src 'self' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'";
        var standard = new ContentSecurityPolicyHeaderWriter(policy);
        // Only the media worker and its bundled FFmpeg pthreads instantiate Wasm.
        var worker =
                new ContentSecurityPolicyHeaderWriter(
                        policy + "; script-src 'self' 'wasm-unsafe-eval'");
        var segment =
                java.util.regex.Pattern.compile("/assets/segment\\.worker-[a-zA-Z0-9_-]+\\.js");
        return (request, response) -> {
            response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
            response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
            var writer = segment.matcher(request.getRequestURI()).matches() ? worker : standard;
            writer.writeHeaders(request, response);
        };
    }

    private AuthenticationSuccessHandler loginHandler(AccountCommands commands) {
        return (req, res, authentication) -> {
            var day = commands.login((Identity) authentication.getPrincipal());
            StorageActivity.mark(req, day);
            res.setStatus(HttpServletResponse.SC_NO_CONTENT);
        };
    }

    private void filters(
            HttpSecurity http,
            Accounts accounts,
            Attempts attempts,
            Activity activity,
            Telemetry telemetry) {
        http.addFilterBefore(
                        new SessionGuard(accounts),
                        org.springframework.security.web.csrf.CsrfFilter.class)
                .addFilterAfter(
                        new LoginLimit(attempts),
                        org.springframework.security.web.csrf.CsrfFilter.class);
        http.addFilterAfter(
                new StorageActivity(activity, telemetry),
                org.springframework.security.web.access.intercept.AuthorizationFilter.class);
    }
}
