@org.springframework.modulith.ApplicationModule(
        allowedDependencies = {
            "access",
            "observability",
            "account",
            "account :: query",
            "vault",
            "vault :: command",
            "library",
            "library :: publication",
            "library :: trash",
            "storage",
            "domain"
        })
package io.crypcloud.transfer;
