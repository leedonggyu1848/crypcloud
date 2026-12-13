package io.crypcloud.library.domain;

import static io.crypcloud.domain.Failure.require;

import jakarta.validation.constraints.Size;
import java.text.Normalizer;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

public record DirectoryChange(
        UUID parentId,
        @Size(max = 255) String name,
        long revision,
        @Size(max = 2048) String sealedName,
        Map<String, Long> siblings) {
    public DirectoryChange {
        if (siblings != null) siblings = Map.copyOf(siblings);
    }

    @Override
    public Map<String, Long> siblings() {
        return siblings == null ? null : Map.copyOf(siblings);
    }

    // Check the exact active siblings the unlocked client compared, under the vault lock.
    void verify(List<Folder> active) {
        if (sealedName != null || active.stream().anyMatch(f -> f.sealedName != null)) {
            require(siblings != null && siblings.size() == active.size());
            for (var f : active)
                require(Long.valueOf(f.revision()).equals(siblings.get(f.id().toString())));
        }
    }

    public void apply(Folder target, List<Folder> active, boolean registered) {
        verify(active);
        if (sealedName != null) {
            require(registered && name == null);
            require(
                    sealedName.matches(
                            "f1[.][a-f0-9-]{36}[.][A-Za-z0-9+/]{43}=[.][A-Za-z0-9+/]{16}[.][A-Za-z0-9+/]{23,}={0,2}"));
            require(active.stream().noneMatch(f -> sealedName.equals(f.sealedName)));
            target.name = "암호화된 폴더 " + target.id().toString().substring(0, 8);
            target.sealedName = sealedName;
            return;
        }
        require(name != null && target.sealedName == null);
        var plain =
                Normalizer.normalize(
                        java.util.Objects.requireNonNull(name).strip(), Normalizer.Form.NFC);
        require(!plain.isBlank() && !Set.of(".", "..").contains(plain));
        require(!plain.contains("/") && !plain.contains("\\") && plain.length() <= 255);
        require(active.stream().noneMatch(f -> f.sealedName == null && plain.equals(f.name)));
        target.name = plain;
    }
}
