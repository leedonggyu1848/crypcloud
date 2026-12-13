package io.crypcloud.domain;

public final class Failure extends RuntimeException {
    private static final long serialVersionUID = 1L;

    public enum Reason {
        INVALID,
        DENIED,
        MISSING,
        CONFLICT
    }

    private final Reason reason;

    public Failure(Reason reason) {
        super(reason.name());
        this.reason = reason;
    }

    public Reason reason() {
        return reason;
    }

    public static Failure missing() {
        return new Failure(Reason.MISSING);
    }

    public static void require(boolean ok) {
        if (!ok) throw new Failure(Reason.CONFLICT);
    }
}
