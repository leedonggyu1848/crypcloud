package io.crypcloud.account.command;

import io.crypcloud.access.Role;
import io.crypcloud.account.Identity;
import io.crypcloud.account.LoginId;
import io.crypcloud.account.persistence.AccountWrites;
import io.crypcloud.account.persistence.Members;
import io.crypcloud.domain.Failure;
import io.crypcloud.vault.command.Vaults;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AccountCommands implements ApplicationRunner {
    private static final String ADMIN_LOGIN = "admin";
    private final Vaults vaults;
    private final Members members;
    private final AccountWrites writes;
    private final PasswordEncoder encoder;
    private final String bootstrap;
    private final Activity activity;

    AccountCommands(
            Vaults vaults,
            Members members,
            AccountWrites writes,
            PasswordEncoder encoder,
            @Value("${cloud.password}") String bootstrap,
            Activity activity) {
        this.vaults = vaults;
        this.members = members;
        this.writes = writes;
        this.encoder = encoder;
        this.bootstrap = bootstrap;
        this.activity = activity;
    }

    static boolean valid(String password) {
        return password != null
                && !password.isBlank()
                && password.length() >= 12
                && password.getBytes(StandardCharsets.UTF_8).length <= 72;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (members.findByLoginId(ADMIN_LOGIN).isPresent()) return;
        if (!valid(bootstrap))
            throw new IllegalArgumentException(
                    "ADMIN_PASSWORD must be 12+ characters and at most 72 bytes");
        create(ADMIN_LOGIN, bootstrap, Role.ADMIN);
    }

    @Transactional
    public void signup(String login, String password) {
        String name = LoginId.normalize(login);
        if (!name.matches("[a-z0-9_-]{3,32}") || name.equals(ADMIN_LOGIN) || !valid(password))
            throw new Failure(Failure.Reason.INVALID);
        create(name, password, Role.USER);
    }

    private void create(String login, String password, Role role) {
        String owner = role == Role.ADMIN ? ADMIN_LOGIN : UUID.randomUUID().toString();
        vaults.initialize(owner);
        if (!writes.insert(owner, login, encoder.encode(password), role) && role != Role.ADMIN)
            throw new Failure(Failure.Reason.CONFLICT);
    }

    @Transactional
    public java.time.LocalDate login(Identity user) {
        writes.login(user.id);
        return activity.record(user.getUsername(), 0, 0);
    }

    @Transactional
    public void password(Identity user, String oldPassword, String password) {
        if (!valid(password)
                || !encoder.matches(
                        oldPassword,
                        members.findByLoginId(user.login).orElseThrow(Failure::missing).hash()))
            throw new Failure(Failure.Reason.INVALID);
        if (!writes.password(user.id, user.generation, encoder.encode(password)))
            throw new Failure(Failure.Reason.CONFLICT);
    }
}
