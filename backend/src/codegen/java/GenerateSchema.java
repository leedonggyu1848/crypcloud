import org.flywaydb.core.Flyway;
import org.jooq.codegen.GenerationTool;
import org.jooq.meta.jaxb.Configuration;
import org.jooq.meta.jaxb.Database;
import org.jooq.meta.jaxb.Generate;
import org.jooq.meta.jaxb.Generator;
import org.jooq.meta.jaxb.Jdbc;
import org.jooq.meta.jaxb.Target;

public final class GenerateSchema {
    private GenerateSchema() {}

    public static void main(String[] args) throws Exception {
        String url = "jdbc:h2:mem:schema;MODE=PostgreSQL;DB_CLOSE_DELAY=-1;DATABASE_TO_LOWER=TRUE";
        Flyway.configure()
                .dataSource(url, "sa", "")
                .locations("filesystem:src/main/resources/db/migration")
                .load()
                .migrate();
        GenerationTool.generate(
                new Configuration()
                        .withJdbc(new Jdbc().withUrl(url).withUser("sa"))
                        .withGenerator(
                                new Generator()
                                        .withDatabase(
                                                new Database()
                                                        .withName("org.jooq.meta.h2.H2Database")
                                                        .withInputSchema("public")
                                                        .withOutputSchemaToDefault(true)
                                                        .withExcludes("flyway_schema_history"))
                                        .withGenerate(
                                                new Generate()
                                                        .withRecords(false)
                                                        .withRelations(false)
                                                        .withDeprecated(false))
                                        .withTarget(
                                                new Target()
                                                        .withPackageName("io.crypdb")
                                                        .withDirectory(args[0]))));
    }
}
