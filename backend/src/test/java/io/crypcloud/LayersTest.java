package io.crypcloud;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import jakarta.persistence.Entity;
import org.junit.jupiter.api.Test;
import org.springframework.stereotype.Repository;
import org.springframework.stereotype.Service;
import org.springframework.web.bind.annotation.RestController;

class LayersTest {
    private static final JavaClasses APP =
            new ClassFileImporter()
                    .withImportOption(new ImportOption.DoNotIncludeTests())
                    .importPackagesOf(CrypCloud.class);

    @Test
    void controllersDoNotAccessPersistence() {
        noClasses()
                .that()
                .areAnnotatedWith(RestController.class)
                .should()
                .dependOnClassesThat()
                .areAnnotatedWith(Repository.class)
                .orShould()
                .dependOnClassesThat()
                .areAssignableTo(org.springframework.data.repository.Repository.class)
                .orShould()
                .dependOnClassesThat()
                .areAnnotatedWith(Entity.class)
                .check(APP);
    }

    @Test
    void onlyRepositoriesExecuteQueries() {
        noClasses()
                .that()
                .areNotAnnotatedWith(Repository.class)
                .should()
                .dependOnClassesThat()
                .resideInAnyPackage(
                        "org.jooq..",
                        "io.crypdb..",
                        "org.springframework.jdbc..",
                        "java.sql..",
                        "javax.sql..")
                .orShould()
                .dependOnClassesThat()
                .areAssignableTo(jakarta.persistence.EntityManager.class)
                .check(APP);
    }

    @Test
    void applicationLogicDoesNotDependOnHttp() {
        noClasses()
                .that()
                .areAnnotatedWith(Service.class)
                .or()
                .areAnnotatedWith(Repository.class)
                .or()
                .areAssignableTo(org.springframework.data.repository.Repository.class)
                .or()
                .areAnnotatedWith(Entity.class)
                .should()
                .dependOnClassesThat()
                .resideInAnyPackage(
                        "org.springframework.web..",
                        "org.springframework.http..",
                        "jakarta.servlet..")
                .orShould()
                .dependOnClassesThat()
                .areAnnotatedWith(RestController.class)
                .check(APP);
    }

    @Test
    void persistenceDoesNotCallServices() {
        noClasses()
                .that()
                .areAnnotatedWith(Repository.class)
                .or()
                .areAssignableTo(org.springframework.data.repository.Repository.class)
                .or()
                .areAnnotatedWith(Entity.class)
                .should()
                .dependOnClassesThat()
                .areAnnotatedWith(Service.class)
                .check(APP);
    }

    @Test
    void queriesUseTypedFields() {
        for (var type : APP) {
            for (var call : type.getMethodCallsFromSelf()) {
                var target = call.getTarget();
                if (!target.getOwner().getPackageName().startsWith("org.jooq")) continue;
                org.junit.jupiter.api.Assertions.assertFalse(
                        target.isAnnotatedWith(org.jooq.PlainSQL.class), call::getDescription);
                if (target.getName().equals("get") && !target.getRawParameterTypes().isEmpty()) {
                    var key = target.getRawParameterTypes().getFirst();
                    org.junit.jupiter.api.Assertions.assertFalse(
                            key.isEquivalentTo(int.class) || key.isEquivalentTo(String.class),
                            call::getDescription);
                }
            }
        }
    }

    @Test
    void jpaQueriesAreNotNativeSql() {
        for (var type : APP) {
            for (var method : type.getMethods()) {
                method.tryGetAnnotationOfType(org.springframework.data.jpa.repository.Query.class)
                        .ifPresent(
                                query ->
                                        org.junit.jupiter.api.Assertions.assertFalse(
                                                query.nativeQuery(), method::getFullName));
            }
        }
    }
}
