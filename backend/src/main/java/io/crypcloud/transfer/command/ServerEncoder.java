package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.crypcloud.access.UserAccess;
import io.crypcloud.domain.Failure;
import io.crypcloud.transfer.domain.ContentRules;
import io.crypcloud.transfer.encoding.EncodingJobs.Job;
import io.crypcloud.vault.Mode;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.function.IntFunction;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

@Service
@UserAccess
public class ServerEncoder {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Logger LOG = LoggerFactory.getLogger(ServerEncoder.class);
    private final OriginalAccess access;

    private final PlaybackCopies copies;
    private final PartWriter parts;
    private final UploadPublication publication;
    private final Transfers transfers;
    private final ObjectMapper mapper;

    ServerEncoder(
            OriginalAccess access,
            PlaybackCopies copies,
            PartWriter parts,
            UploadPublication publication,
            Transfers transfers,
            ObjectMapper mapper) {
        this.access = access;

        this.copies = copies;
        this.parts = parts;
        this.publication = publication;
        this.transfers = transfers;
        this.mapper = mapper;
    }

    public void validate(UUID id, List<Integer> heights) {
        var source = access.active(id);
        require(source.mode() == Mode.PLAIN && source.sourceId() == null);
        for (int height : heights) require(!access.hasCopy(id, height == 0 ? null : height));
    }

    public void encode(Job job, List<Integer> heights, IntFunction<byte[]> content) {
        try {
            var dir = Files.createTempDirectory("crypcloud-video-");
            try {
                process(job, heights, dir, content);
            } finally {
                clean(dir);
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (CancellationException cancelled) {
            LOG.debug("Encoding cancelled {}", job.id);
        } catch (IOException | Failure error) {
            LOG.warn("Encoding failed {}", job.id, error);
        }
    }

    private void process(Job job, List<Integer> heights, Path dir, IntFunction<byte[]> content)
            throws IOException, InterruptedException {
        var source = access.active(job.source);
        require(source.mode() == Mode.PLAIN && source.sourceId() == null);
        require(Files.getFileStore(dir).getUsableSpace() > source.sizeBytes() + 67108864);
        try (var output = Files.newOutputStream(dir.resolve("source"))) {
            for (int i = 0; i < source.count(); i++) {
                job.update(0.1 * i / source.count());
                output.write(content.apply(i));
            }
        }
        var video = new Ffmpeg(dir).probe(mapper, job::check);
        for (int i = 0; i < heights.size(); i++) {
            job.check();
            int height = heights.get(i);
            var folder = Files.createDirectory(dir.resolve("copy" + height));
            try {
                Files.createLink(folder.resolve("source"), dir.resolve("source"));
                convert(job, folder, video, height, i, heights.size());
            } catch (Failure | IOException error) {
                LOG.warn("Encoding failed {} height {}", job.id, height, error);
            } finally {
                clean(folder);
            }
        }
    }

    private void convert(Job job, Path folder, Ffmpeg.Video video, int height, int index, int count)
            throws IOException, InterruptedException {
        var ffmpeg = new Ffmpeg(folder);
        double step = 0.9 / count;
        double start = 0.1 + index * step;
        var durations =
                ffmpeg.convert(video, height, value -> job.update(start + step * 0.8 * value));
        job.check();
        var ticket =
                copies.beginPlayback(job.source, durations.size() + 1, height == 0 ? null : height);
        boolean committed = false;
        try {
            for (int i = 0; i < ticket.count(); i++) {
                job.update(start + step * (0.8 + 0.2 * i / ticket.count()));
                var bytes = ffmpeg.read(i);
                parts.upload(ticket.id(), i, bytes, ContentRules.digest(bytes));
            }
            job.check();
            publication.commit(ticket.id(), manifest(job.source, ticket.id(), height, durations));
            committed = true;
            job.published(height);
        } finally {
            if (!committed) transfers.cancel(ticket.id());
        }
    }

    private String manifest(UUID source, UUID id, int height, List<Double> durations)
            throws IOException {
        var salt = new byte[32];
        RANDOM.nextBytes(salt);
        return mapper.writeValueAsString(
                Map.of(
                        "id",
                        id,
                        "source",
                        source,
                        "height",
                        height,
                        "salt",
                        Base64.getEncoder().encodeToString(salt),
                        "durations",
                        durations));
    }

    private static void clean(Path directory) throws IOException {
        try (var files = Files.newDirectoryStream(directory)) {
            for (var file : files) Files.deleteIfExists(file);
        }
        Files.deleteIfExists(directory);
    }
}
