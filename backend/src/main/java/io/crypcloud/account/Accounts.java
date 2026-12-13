package io.crypcloud.account;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.UUID;
import org.jooq.DSLContext;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class Accounts implements UserDetailsService, ApplicationRunner {
    private final DSLContext db;
    private final PasswordEncoder encoder;
    private final String bootstrap;
    private final Activity activity;

    Accounts(
            DSLContext db,
            PasswordEncoder encoder,
            @Value("${cloud.password}") String bootstrap,
            Activity activity) {
        this.db = db;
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
        if (db.fetchOne("select 1 from account where login_id='admin'") != null) return;
        if (!valid(bootstrap))
            throw new IllegalArgumentException(
                    "ADMIN_PASSWORD must be 12+ characters and at most 72 bytes");
        create("admin", bootstrap, true);
    }

    @Transactional
    public void signup(String login, String password) {
        String name = normalize(login);
        if (!name.matches("[a-z0-9_-]{3,32}") || name.equals("admin") || !valid(password))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        create(name, password, false);
    }

    private void create(String login, String password, boolean admin) {
        String owner = admin ? "admin" : UUID.randomUUID().toString();
        db.execute(
                "insert into vault(owner_id,vault_id) values(?,?) on conflict do nothing",
                owner,
                UUID.randomUUID());
        int count =
                db.execute(
                        "insert into account(account_id,owner_id,login_id,password_hash,account_role,status) values(?,?,?,?,?,'ACTIVE') on conflict do nothing",
                        UUID.randomUUID(),
                        owner,
                        login,
                        encoder.encode(password),
                        admin ? "ADMIN" : "USER");
        if (count == 0 && !admin) throw new ResponseStatusException(HttpStatus.CONFLICT);
    }

    @Override
    public Identity loadUserByUsername(String login) {
        var row =
                db.fetchOne(
                        "select account_id,owner_id,login_id,password_hash,generation,account_role,status from account where login_id=?",
                        normalize(login));
        if (row == null) throw new UsernameNotFoundException("Invalid credentials");
        return new Identity(
                row.get(0, UUID.class),
                row.get(1, String.class),
                row.get(2, String.class),
                row.get(3, String.class),
                row.get(4, Long.class),
                "ADMIN".equals(row.get(5)),
                "ACTIVE".equals(row.get(6)));
    }

    public boolean current(Identity user) {
        return db.fetchOne(
                        "select 1 from account where account_id=? and generation=? and status='ACTIVE'",
                        user.id,
                        user.generation)
                != null;
    }

    @Transactional
    public void login(Identity user) {
        db.execute(
                "update account set last_login_at=current_timestamp where account_id=?", user.id);
        activity.record(user.getUsername(), 0, 0);
    }

    @Transactional
    public void password(Identity user, String oldPassword, String password) {
        if (!valid(password)
                || !encoder.matches(oldPassword, loadUserByUsername(user.login).getPassword()))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
        if (db.execute(
                        "update account set password_hash=?, generation=generation+1, revision=revision+1 where account_id=? and generation=?",
                        encoder.encode(password),
                        user.id,
                        user.generation)
                != 1) throw new ResponseStatusException(HttpStatus.CONFLICT);
    }
}
