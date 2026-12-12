package io.crypcloud.security;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;

@Configuration
@EnableMethodSecurity
class SecurityConfiguration {
    @Bean
    UserDetailsService users(@Value("${cloud.password}") String password) {
        if (password.isBlank()
                || password.length() < 12
                || password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72)
            throw new IllegalArgumentException(
                    "ADMIN_PASSWORD must be 12+ characters and at most 72 bytes");
        var encoder = PasswordEncoderFactories.createDelegatingPasswordEncoder();
        return new InMemoryUserDetailsManager(
                User.withUsername("admin")
                        .password(encoder.encode(password))
                        .roles("USER", "ADMIN")
                        .build());
    }

    @Bean
    SecurityFilterChain api(HttpSecurity http) throws Exception {
        return http.authorizeHttpRequests(
                        auth ->
                                auth.dispatcherTypeMatchers(jakarta.servlet.DispatcherType.ERROR)
                                        .permitAll()
                                        .requestMatchers(
                                                HttpMethod.GET,
                                                "/",
                                                "/index.html",
                                                "/assets/**",
                                                "/api/session")
                                        .permitAll()
                                        .requestMatchers("/api/**", "/v3/api-docs/**")
                                        .hasRole("USER")
                                        .anyRequest()
                                        .denyAll())
                .exceptionHandling(
                        errors ->
                                errors.authenticationEntryPoint(
                                        new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
                .formLogin(
                        form ->
                                form.loginProcessingUrl("/api/login")
                                        .successHandler(
                                                (req, res, a) ->
                                                        res.setStatus(
                                                                HttpServletResponse.SC_NO_CONTENT))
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
                .headers(
                        headers ->
                                headers.contentSecurityPolicy(
                                        csp ->
                                                csp.policyDirectives(
                                                        "default-src 'self'; frame-ancestors"
                                                                + " 'none'; object-src 'none'; base-uri"
                                                                + " 'none'; img-src 'self' blob: data:;"
                                                                + " media-src 'self' blob:; worker-src"
                                                                + " 'self' blob:; style-src 'self'"
                                                                + " 'unsafe-inline'")))
                .build();
    }
}
