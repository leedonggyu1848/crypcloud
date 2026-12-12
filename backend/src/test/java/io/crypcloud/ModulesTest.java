package io.crypcloud;

import org.junit.jupiter.api.Test;
import org.springframework.modulith.core.ApplicationModules;

class ModulesTest {
    @Test
    void verifyBoundaries() {
        ApplicationModules.of(CrypCloud.class).verify();
    }
}
