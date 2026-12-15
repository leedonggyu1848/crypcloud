package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.crypcloud.domain.Failure;
import io.crypcloud.transfer.domain.PlaybackHeights;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest
class PlaybackHeightsTest {
    @Autowired JdbcTemplate db;

    @Test
    void definesSupportedHeightsAndDefaultConversion() {
        assertThat(PlaybackHeights.DEFAULT).isZero();
        assertThat(PlaybackHeights.SUPPORTED).containsExactlyInAnyOrder(360, 720, 1080);
        assertThat(PlaybackHeights.MAX_COPIES).isEqualTo(PlaybackHeights.SUPPORTED.size() + 1);

        assertThat(PlaybackHeights.isStored(null)).isTrue();
        assertThat(PlaybackHeights.isStored(PlaybackHeights.DEFAULT)).isFalse();
        assertThat(PlaybackHeights.isRequested(PlaybackHeights.DEFAULT)).isTrue();
        assertThat(PlaybackHeights.isRequested(null)).isFalse();
        assertThat(PlaybackHeights.stored(PlaybackHeights.DEFAULT)).isNull();

        for (int height : PlaybackHeights.SUPPORTED) {
            assertThat(PlaybackHeights.isStored(height)).isTrue();
            assertThat(PlaybackHeights.isRequested(height)).isTrue();
            assertThat(PlaybackHeights.stored(height)).isEqualTo(height);
        }

        for (int invalid : List.of(-1, 144, 480, 2160)) {
            assertThat(PlaybackHeights.isStored(invalid)).isFalse();
            assertThat(PlaybackHeights.isRequested(invalid)).isFalse();
            assertThatThrownBy(() -> PlaybackHeights.stored(invalid)).isInstanceOf(Failure.class);
        }
    }

    @Test
    void validatesRequestedHeightLists() {
        PlaybackHeights.requireRequested(List.of(0));
        PlaybackHeights.requireRequested(List.of(360, 720, 1080));
        PlaybackHeights.requireRequested(List.of(0, 360, 720, 1080));

        assertThatThrownBy(() -> PlaybackHeights.requireRequested(null))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(List.of()))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(Arrays.asList((Integer) null)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(Arrays.asList(0, null)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(List.of(0, 0)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(List.of(360, 360)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(List.of(480)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> PlaybackHeights.requireRequested(List.of(0, 360, 720, 1080, 1440)))
                .isInstanceOf(Failure.class);
    }

    @Test
    void databaseConstraintMatchesPlaybackHeights() {
        var owner = "height-constraint-" + UUID.randomUUID();
        var entry = UUID.randomUUID();
        var source = UUID.randomUUID();
        db.update(
                "insert into vault(owner_id,vault_id,used_bytes) values(?,?,0)",
                owner,
                UUID.randomUUID());
        db.update(
                "insert into entry(id,owner_id,name,current_id,modified,revision) values(?,?,?, ?,current_timestamp,1)",
                entry,
                owner,
                "video.mp4",
                source);
        insertOriginal(source, owner, entry, null, null);

        var candidates = new LinkedHashSet<Integer>();
        candidates.add(PlaybackHeights.stored(PlaybackHeights.DEFAULT));
        candidates.add(PlaybackHeights.DEFAULT);
        candidates.addAll(PlaybackHeights.SUPPORTED);
        candidates.addAll(List.of(-1, 144, 240, 480, 540, 1440, 2160));

        for (Integer height : candidates) {
            if (PlaybackHeights.isStored(height)) {
                insertOriginal(UUID.randomUUID(), owner, entry, source, height);
            } else {
                assertThatThrownBy(
                                () ->
                                        insertOriginal(
                                                UUID.randomUUID(), owner, entry, source, height))
                        .isInstanceOf(DataIntegrityViolationException.class);
            }
        }

        for (int height : PlaybackHeights.SUPPORTED) {
            assertThatThrownBy(() -> insertOriginal(UUID.randomUUID(), owner, entry, null, height))
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    private void insertOriginal(
            UUID id, String owner, UUID entry, UUID source, Integer playbackHeight) {
        db.update(
                "insert into original(id,owner_id,entry_id,expected,mode,size_bytes,mime,name,state,manifest,thumbnail_bytes,source_id,segment_count,playback_height) values(?,?,?,0,'PLAIN',1,'video/mp4','playback','ACTIVE','ok',0,?,?,?)",
                id,
                owner,
                entry,
                source,
                source == null ? null : 2,
                playbackHeight);
    }
}
