package io.crypcloud.transfer.command;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.crypcloud.domain.Failure;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.encoding.EncodingJobs;
import io.crypcloud.transfer.query.ContentReader;
import io.crypcloud.transfer.query.TransferQueries;
import io.crypcloud.vault.Mode;
import io.crypcloud.vault.command.Vaults;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.security.test.context.support.WithUserDetails;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
class ServerEncodingTest {
    @Autowired EncodingJobs jobs;
    @Autowired Transfers transfers;
    @Autowired PlaybackCopies copies;
    @Autowired PartWriter writer;
    @Autowired UploadPublication publication;
    @Autowired TransferQueries queries;
    @Autowired ContentReader reader;
    @Autowired Vaults vaults;
    @Autowired JdbcTemplate db;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;

    private UUID publish(byte[] data) {
        var source =
                transfers
                        .begin(
                                new Begin(
                                        null,
                                        null,
                                        0,
                                        Mode.PLAIN,
                                        "test.mp4",
                                        "video/mp4",
                                        (long) data.length))
                        .id();
        writer.upload(source, 0, data, ContentRules.digest(data));
        publication.commit(source, "source");
        return source;
    }

    private EncodingJobs.Status await(UUID id, UUID job) throws InterruptedException {
        for (int i = 0; i < 300; i++) {
            var info = jobs.status(id, job);
            if (!List.of("queued", "running").contains(info.state())) return info;
            Thread.sleep(50);
        }
        throw new AssertionError("encoding timeout");
    }

    @Test
    @WithMockUser("encoding-locked")
    void rejectsEncryptedSourceAndOtherOwners() throws Exception {
        vaults.registerKey("check");
        var id =
                transfers
                        .begin(new Begin(null, null, 0, Mode.ENCRYPTED, null, "video/mp4", 0L))
                        .id();
        publication.commit(id, "source", HistoryTest.sealed(id));
        var url = "/api/versions/" + id + "/encoding";
        mvc.perform(post(url).with(csrf()).contentType("application/json").content("[360]"))
                .andExpect(status().isConflict());
        mvc.perform(
                        post(url)
                                .with(user("elsewhere"))
                                .with(csrf())
                                .contentType("application/json")
                                .content("[360]"))
                .andExpect(status().isNotFound());
    }

    @Test
    @WithUserDetails("admin")
    void badInputDoesNotPublishOrRemoveOriginal() throws Exception {
        var bytes = new byte[] {1, 2, 3};
        var id = publish(bytes);
        assertThatThrownBy(() -> jobs.submit(id, List.of())).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(id, List.of(144))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(id, List.of(360, 360))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(id, List.of(0, 0))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(id, Arrays.asList((Integer) null)))
                .isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(id, List.of(0, 360, 720, 1080, 1440)))
                .isInstanceOf(Failure.class);
        var status = jobs.submit(id, List.of(0));
        assertThat(await(id, status.job()).state()).isEqualTo("failed");
        assertThat(queries.renditions(id)).isEmpty();
        assertThat(reader.read(id, 0)).containsExactly(bytes);
    }

    @Test
    @WithUserDetails("admin")
    void defaultHeightUsesZeroOnEncodingAndNullInDirectApi() throws Exception {
        var id = publish(new byte[] {1, 2, 3});
        var copyId = copies.beginPlayback(id, 2).id();
        var part = new byte[] {4, 5};
        for (int i = 0; i < 2; i++) writer.upload(copyId, i, part, ContentRules.digest(part));
        publication.commit(copyId, "default");

        assertThat(
                        db.queryForObject(
                                "select playback_height from original where id=?",
                                Integer.class,
                                copyId))
                .isNull();
        assertThat(queries.renditions(id))
                .containsExactly(new TransferQueries.Rendition(copyId, 0, 4));
        assertThatThrownBy(() -> copies.beginPlayback(id, 2, 0)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> copies.beginPlayback(id, 2)).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(id, List.of(0))).isInstanceOf(Failure.class);

        var encodingUrl = "/api/versions/" + id + "/encoding";
        var playbackUrl = "/api/versions/" + id + "/playback";
        for (var invalid :
                List.of("[]", "[null]", "[0,0]", "[480]", "[0,360,720,1080,1440]", "[0]")) {
            mvc.perform(
                            post(encodingUrl)
                                    .with(csrf())
                                    .contentType("application/json")
                                    .content(invalid))
                    .andExpect(status().isConflict());
        }
        mvc.perform(post(playbackUrl + "?count=2&height=0").with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(post(playbackUrl + "?count=2").with(csrf())).andExpect(status().isConflict());
    }

    @Test
    void playlistCountsOnlyMediaSegments(@TempDir Path dir) throws IOException {
        var ffmpeg = new Ffmpeg(dir);
        var playlist = dir.resolve("index.m3u8");
        String header = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n";
        String segment = "#EXTINF:4.0,\npart0.m4s\n";
        Files.writeString(playlist, header);
        assertThatThrownBy(ffmpeg::readDurations).isInstanceOf(Failure.class);
        Files.writeString(playlist, header + segment);
        assertThat(ffmpeg.readDurations()).containsExactly(4.0);
        Files.writeString(playlist, header + segment.repeat(19_999));
        assertThat(ffmpeg.readDurations()).hasSize(19_999);
        Files.writeString(playlist, header + segment.repeat(20_000));
        assertThatThrownBy(ffmpeg::readDurations).isInstanceOf(Failure.class);
    }

    @Test
    void encodedPartAllowsExactly32MiB(@TempDir Path dir) throws IOException {
        var ffmpeg = new Ffmpeg(dir);
        int limit = 32 * 1024 * 1024;
        try (var file = new RandomAccessFile(dir.resolve("part0.m4s").toFile(), "rw")) {
            file.setLength(limit);
            assertThat(ffmpeg.read(1)).hasSize(limit);
            file.setLength(limit + 1);
            assertThatThrownBy(() -> ffmpeg.read(1)).isInstanceOf(Failure.class);
        }
    }

    @Test
    @WithUserDetails("admin")
    void publishesActualFmp4AndScopesJobsToOwner(@TempDir Path dir) throws Exception {
        var file = dir.resolve("sample.mp4");
        Assumptions.assumeTrue(Files.isExecutable(Path.of("/usr/bin/ffmpeg")));
        var process =
                new ProcessBuilder(
                                "ffmpeg",
                                "-v",
                                "error",
                                "-f",
                                "lavfi",
                                "-i",
                                "testsrc2=size=640x360:rate=24",
                                "-t",
                                "5",
                                "-c:v",
                                "libx264",
                                "-preset",
                                "ultrafast",
                                file.toString())
                        .start();
        assertThat(process.waitFor(15, TimeUnit.SECONDS)).isTrue();
        assertThat(process.exitValue()).isZero();
        var id = publish(Files.readAllBytes(file));
        var url = "/api/versions/" + id + "/encoding";
        var job = jobs.submit(id, List.of(360, 720)).job();
        assertThat(await(id, job).completed()).containsExactly(360);
        var copy = queries.renditions(id).getFirst();
        assertThat(copy.height()).isEqualTo(360);
        var description = reader.describe(copy.id());
        assertThat(description.digests()).hasSize(3);
        var meta = mapper.readTree(description.manifest());
        assertThat(meta.path("durations").size()).isEqualTo(2);
        assertThat(meta.path("source").asText()).isEqualTo(id.toString());
        assertThat(reader.read(copy.id(), 0)).isNotEmpty();
        assertThatThrownBy(() -> jobs.submit(id, List.of(360))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> jobs.submit(copy.id(), List.of(0))).isInstanceOf(Failure.class);
        var second = jobs.submit(id, List.of(0));
        jobs.cancel(id, second.job());
        assertThat(await(id, second.job()).state()).isEqualTo("cancelled");
        var third = jobs.submit(id, List.of(0)).job();
        assertThat(await(id, third).completed()).containsExactly(0);
        var fallback = queries.renditions(id).getFirst();
        assertThat(fallback.height()).isZero();
        assertThat(
                        db.queryForObject(
                                "select playback_height from original where id=?",
                                Integer.class,
                                fallback.id()))
                .isNull();
        assertThatThrownBy(() -> jobs.submit(id, List.of(0))).isInstanceOf(Failure.class);
        assertThatThrownBy(() -> copies.beginPlayback(id, 2)).isInstanceOf(Failure.class);
        var path = url + "/" + job;
        mvc.perform(get(path).with(user("other"))).andExpect(status().isNotFound());
        mvc.perform(delete(path).with(user("other")).with(csrf())).andExpect(status().isNotFound());
    }
}
