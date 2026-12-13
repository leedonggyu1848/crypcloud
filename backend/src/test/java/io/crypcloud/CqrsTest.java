package io.crypcloud;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import jakarta.persistence.Entity;
import org.junit.jupiter.api.Test;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;

class CqrsTest {
    private static final JavaClasses APP =
            new ClassFileImporter()
                    .withImportOption(new ImportOption.DoNotIncludeTests())
                    .importPackagesOf(CrypCloud.class);
    private static final String QUERY = "..query..";
    private static final String COMMAND = "..command..";
    private static final String WRITE_STORE = "..persistence..";

    @Test
    void queriesCannotUseManagedEntitiesOrCommands() {
        noClasses()
                .that()
                .resideInAPackage(QUERY)
                .should()
                .dependOnClassesThat()
                .resideInAnyPackage(COMMAND, WRITE_STORE, "org.springframework.data..")
                .orShould()
                .dependOnClassesThat()
                .areAnnotatedWith(Entity.class)
                .check(APP);
    }

    @Test
    void commandsDoNotUseReadModels() {
        noClasses()
                .that()
                .resideInAnyPackage(COMMAND, WRITE_STORE)
                .should()
                .dependOnClassesThat()
                .resideInAPackage(QUERY)
                .check(APP);
    }

    @Test
    void domainHasNoApplicationOrStorageDependencies() {
        noClasses()
                .that()
                .resideInAPackage("..domain..")
                .should()
                .dependOnClassesThat()
                .resideInAnyPackage(
                        COMMAND, QUERY, "io.crypcloud.*.persistence..", "org.jooq..", "io.crypdb..")
                .check(APP);
    }

    @Test
    void projectionsCannotLoadEntitiesOrInvokeCommands() {
        noClasses()
                .that()
                .resideInAPackage("..projection..")
                .should()
                .dependOnClassesThat()
                .resideInAnyPackage(COMMAND, QUERY, "org.springframework.data..")
                .orShould()
                .dependOnClassesThat()
                .areAnnotatedWith(Entity.class)
                .orShould()
                .dependOnClassesThat()
                .areAssignableTo(org.springframework.data.repository.Repository.class)
                .check(APP);
    }

    @Test
    void queryTransactionsAreReadOnly() {
        for (var type : APP) {
            if (!type.getPackageName().contains(".query")) continue;
            if (type.isAnnotatedWith(Service.class)) {
                assertTrue(type.getAnnotationOfType(Transactional.class).readOnly(), type::getName);
            }
            for (var method : type.getMethods()) {
                method.tryGetAnnotationOfType(Transactional.class)
                        .ifPresent(tx -> assertTrue(tx.readOnly(), method::getFullName));
            }
        }
    }

    @Test
    void queryCodeCannotMutateOrLockRows() {
        for (var type : APP) {
            if (!type.getPackageName().contains(".query")) continue;
            for (var call : type.getMethodCallsFromSelf()) {
                var target = call.getTarget();
                if (!target.getOwner().getPackageName().startsWith("org.jooq")) continue;
                assertFalse(
                        target.getName()
                                .matches(
                                        "(insert|update|delete|merge|truncate|batch|execute|forUpdate|forShare|forNoKeyUpdate|forKeyShare).*"),
                        call::getDescription);
            }
        }
    }

    @Test
    void endpointsFollowTheirDirection() {
        for (var type : APP) {
            if (!type.getPackageName()
                    .matches("io[.]crypcloud[.](account|library|transfer|vault)([.].*)?")) continue;
            for (var method : type.getMethods()) {
                if (method.isAnnotatedWith(GetMapping.class))
                    assertTrue(type.getPackageName().contains(".query"), method::getFullName);
                if (method.isAnnotatedWith(PostMapping.class)
                        || method.isAnnotatedWith(PutMapping.class)
                        || method.isAnnotatedWith(PatchMapping.class)
                        || method.isAnnotatedWith(DeleteMapping.class))
                    assertTrue(type.getPackageName().contains(".command"), method::getFullName);
            }
        }
    }
}
