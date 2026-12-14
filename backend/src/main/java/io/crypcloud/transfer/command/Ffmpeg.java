package io.crypcloud.transfer.command;

import static io.crypcloud.domain.Failure.require;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.DoubleConsumer;

final class Ffmpeg {
    private static final List<String> INPUT =
            List.of(
                    "-v",
                    "error",
                    "-protocol_whitelist",
                    "file",
                    "-format_whitelist",
                    "mov,matroska,webm,avi,ogg,mpegts",
                    "-threads",
                    "2",
                    "-i",
                    "source");
    private static final List<String> HLS =
            List.of(
                    "-f",
                    "hls",
                    "-hls_playlist_type",
                    "vod",
                    "-hls_time",
                    "4",
                    "-hls_segment_type",
                    "fmp4",
                    "-hls_fmp4_init_filename",
                    "init.mp4",
                    "-hls_segment_filename",
                    "part%d.m4s",
                    "index.m3u8");

    private final Path directory;

    Ffmpeg(Path directory) {
        this.directory = directory;
    }

    record Video(int height, double duration) {}

    Video probe(ObjectMapper mapper, Runnable check) throws IOException, InterruptedException {
        var args =
                new ArrayList<>(
                        List.of(
                                "ffprobe",
                                "-select_streams",
                                "V:0",
                                "-show_entries",
                                "stream=width,height:stream_side_data=rotation:format=duration",
                                "-of",
                                "json"));
        args.addAll(INPUT);
        execute(args, check, 60);
        var root = mapper.readTree(directory.resolve("report").toFile());
        var video = root.path("streams").path(0);
        int rotation = video.path("side_data_list").path(0).path("rotation").asInt();
        int height = video.path(rotation % 180 == 0 ? "height" : "width").asInt();
        double duration = root.path("format").path("duration").asDouble();
        require(height > 0 && duration > 0 && duration <= 79996);
        return new Video(height, duration);
    }

    List<Double> convert(Video video, int height, DoubleConsumer progress)
            throws IOException, InterruptedException {
        require(height <= video.height());
        int target = height == 0 ? video.height() : height;
        var args = command(target);
        int[] next = {0};
        execute(
                args,
                () -> {
                    while (Files.exists(segment(next[0] + 1))) next[0]++;
                    require(next[0] < 20000);
                    progress.accept(Math.min(1, next[0] * 4 / video.duration()));
                },
                86400);
        var durations =
                Files.readAllLines(directory.resolve("index.m3u8")).stream()
                        .filter(line -> line.startsWith("#EXTINF:"))
                        .map(line -> Double.parseDouble(line.substring(8, line.indexOf(','))))
                        .toList();
        require(!durations.isEmpty() && durations.size() < 20000);
        require(durations.stream().allMatch(d -> d > 0 && Double.isFinite(d)));
        return durations;
    }

    private static List<String> command(int target) {
        String bitrate =
                target <= 360
                        ? "800k"
                        : target <= 720 ? "2500k" : target <= 1080 ? "5000k" : "12000k";
        var args =
                new ArrayList<>(
                        List.of("ffmpeg", "-nostdin", "-y", "-xerror", "-filter_threads", "2"));
        args.addAll(INPUT);
        args.addAll(
                List.of(
                        "-map",
                        "0:V:0",
                        "-map",
                        "0:a:0?",
                        "-map_metadata",
                        "-1",
                        "-map_chapters",
                        "-1",
                        "-vf",
                        "scale=-2:" + (target / 2 * 2) + ",fps=30",
                        "-pix_fmt",
                        "yuv420p",
                        "-c:v",
                        "libx264",
                        "-threads",
                        "2",
                        "-preset",
                        "veryfast",
                        "-b:v",
                        bitrate,
                        "-maxrate",
                        bitrate,
                        "-bufsize",
                        "12M",
                        "-g",
                        "120",
                        "-sc_threshold",
                        "0",
                        "-bf",
                        "0",
                        "-c:a",
                        "aac",
                        "-b:a",
                        "128k",
                        "-ac",
                        "2",
                        "-ar",
                        "48000"));
        args.addAll(HLS);
        return args;
    }

    private Path segment(int index) {
        return directory.resolve(index == 0 ? "init.mp4" : "part" + (index - 1) + ".m4s");
    }

    byte[] read(int index) throws IOException {
        var file = segment(index);
        require(Files.size(file) <= 32 * 1024 * 1024);
        return Files.readAllBytes(file);
    }

    private void execute(List<String> args, Runnable check, int seconds)
            throws IOException, InterruptedException {
        check.run();
        var builder =
                new ProcessBuilder(args)
                        .directory(directory.toFile())
                        .redirectOutput(directory.resolve("report").toFile())
                        .redirectError(ProcessBuilder.Redirect.DISCARD);
        builder.environment().clear();
        var process = builder.start();
        try {
            var deadline = Instant.now().plusSeconds(seconds);
            while (!process.waitFor(300, TimeUnit.MILLISECONDS)) {
                check.run();
                require(Instant.now().isBefore(deadline));
                require(Files.getFileStore(directory).getUsableSpace() > 67108864);
            }
            require(process.exitValue() == 0);
        } finally {
            if (process.isAlive()) process.destroyForcibly().waitFor();
        }
    }
}
