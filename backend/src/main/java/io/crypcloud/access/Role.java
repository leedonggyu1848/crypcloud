package io.crypcloud.access;

public enum Role {
    ADMIN,
    USER;

    public String[] authorities() {
        return this == ADMIN
                ? new String[] {USER.name(), ADMIN.name()}
                : new String[] {USER.name()};
    }
}
