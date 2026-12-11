import java.nio.file.Path;
import mil.army.usace.hec.dss.migrator.Dss7Migrator;

class MigrateDss {
    public static void main(String[] args) {
        var result = Dss7Migrator.withCacheDir(Path.of(args[1])).migrate(Path.of(args[0]));
        System.out.println(result);
        if (!result.succeeded()) System.exit(1);
    }
}
