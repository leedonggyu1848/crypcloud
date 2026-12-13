@org.springframework.modulith.ApplicationModule(
        allowedDependencies = {
            "access",
            "vault",
            "vault :: command",
            "library",
            "library :: publication",
            "library :: trash",
            "storage",
            "domain"
        })
package io.crypcloud.transfer;
