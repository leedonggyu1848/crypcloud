package io.crypcloud.library.query.file;

import static io.crypcloud.domain.Failure.require;

import io.crypcloud.access.UserAccess;
import io.crypcloud.library.domain.Directory;
import io.crypcloud.library.query.folder.Directories;
import io.crypcloud.vault.CurrentOwner;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.query.VaultReader;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
@UserAccess
public class Library {
    private final LibraryQueries queries;
    private final VaultReader vaults;

    private final Directories directories;

    Library(LibraryQueries queries, VaultReader vaults, Directories directories) {
        this.directories = directories;
        this.queries = queries;
        this.vaults = vaults;
    }

    public record Item(
            UUID id,
            UUID folderId,
            String name,
            UUID version,
            long revision,
            Mode mode,
            long size,
            String mime,
            @com.fasterxml.jackson.annotation.JsonInclude(
                            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                    String sealedInfo,
            boolean thumbnail,
            OffsetDateTime modified,
            OffsetDateTime trashed,
            UUID playback,
            @com.fasterxml.jackson.annotation.JsonInclude(
                            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_DEFAULT)
                    boolean hasRenditions,
            boolean favorite,
            UUID metadataId,
            long metadataRevision) {}

    public record Snapshot(
            UUID vaultId,
            String keyCheck,
            long used,
            long limit,
            List<Directory> folders,
            List<Item> files) {
        public Snapshot {
            folders = List.copyOf(folders);
            files = List.copyOf(files);
        }
    }

    public Snapshot browse() {
        return browse(null, null, null, null);
    }

    public Snapshot browse(UUID folder, Boolean trash, OffsetDateTime before, UUID after) {
        String owner = CurrentOwner.id();
        if (folder != null) directories.requireActive(folder);
        require((before == null) == (after == null));
        var v = vaults.current();
        return new Snapshot(
                v.id(),
                v.keyCheck(),
                v.used(),
                v.limit(),
                trash == null && after == null ? directories.list() : List.of(),
                queries.browse(owner, folder, trash, before, after));
    }
}
