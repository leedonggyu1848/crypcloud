package io.crypcloud.transfer.command;

final class PlaybackLimits {
    private PlaybackLimits() {}

    static final int INIT_PARTS = 1;
    static final int MAX_PARTS = 20_000;
    static final int MAX_MEDIA_SEGMENTS = MAX_PARTS - INIT_PARTS;
    static final int MAX_PART_BYTES = 32 * 1024 * 1024;
}
