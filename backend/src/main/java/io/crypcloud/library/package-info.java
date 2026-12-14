@org.springframework.modulith.ApplicationModule(
        allowedDependencies = {
            "access",
            "observability",
            "vault",
            "vault :: command",
            "account :: command",
            "vault :: query",
            "domain"
        })
package io.crypcloud.library;
