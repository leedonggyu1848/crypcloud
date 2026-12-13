package io.crypcloud.account;

import java.util.Locale;

public final class LoginId {
    private LoginId() {}

    public static String normalize(String login) {
        return login == null ? "" : login.strip().toLowerCase(Locale.ROOT);
    }
}
