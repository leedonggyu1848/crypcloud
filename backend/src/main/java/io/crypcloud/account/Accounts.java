package io.crypcloud.account;

import io.crypcloud.access.Role;
import io.crypcloud.domain.Failure;
import io.crypcloud.vault.Vaults;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class Accounts implements UserDetailsService, ApplicationRunner {
    private static final String ADMIN_LOGIN = "admin";
    private final Vaults vaults;
    private final Members members;
    private final AccountWrites writes;
    private final PasswordEncoder encoder;
    private final String bootstrap;
    private final Activity activity;

    Accounts(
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

    public static String normalize(String login) {
        return login == null ? "" : login.strip().toLowerCase(Locale.ROOT);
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
        String name = normalize(login);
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

    @Override
    public Identity loadUserByUsername(String login) {
        return members.findByLoginId(normalize(login))
                .map(Member::identity)
                .orElseThrow(() -> new UsernameNotFoundException("Invalid credentials"));
    }

    public boolean current(Identity user) {
        return members.existsByAccountIdAndGenerationAndStatus(
                user.id, user.generation, AccountStatus.ACTIVE);
    }

    @Transactional
    public void login(Identity user) {
        writes.login(user.id);
        activity.record(user.getUsername(), 0, 0);
    }

    @Transactional
    public void password(Identity user, String oldPassword, String password) {
        if (!valid(password)
                || !encoder.matches(oldPassword, loadUserByUsername(user.login).getPassword()))
            throw new Failure(Failure.Reason.INVALID);
        if (!writes.password(user.id, user.generation, encoder.encode(password)))
            throw new Failure(Failure.Reason.CONFLICT);
    }
}
