package io.crypcloud.account.query;

import io.crypcloud.account.Identity;
import io.crypcloud.account.LoginId;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class Accounts implements UserDetailsService {
    private final Credentials records;

    Accounts(Credentials records) {
        this.records = records;
    }

    @Override
    public Identity loadUserByUsername(String login) {
        return records.byLogin(LoginId.normalize(login))
                .orElseThrow(() -> new UsernameNotFoundException("Invalid credentials"));
    }

    public boolean current(Identity user) {
        return records.active(user.id, user.generation);
    }
}
