# Setting up the `aiagent` access

Run by a human admin. Sources: `infrastructure/scripts/ai-debug.sh` and
`infrastructure/scripts/ai-readonly-role.sql`.

The user has no `docker` group and no general `sudo`: either one is equivalent to root.

Note: `ai-debug.sh` is not in the repo at the moment; the installed copy is `/usr/local/sbin/ai-debug`.
Its `applog` must accept `opscli` (the `storage/logs/opscli/` folder) next to `api`, `web`, `worker`
and `dbcli`. The admin updates the server copy by hand.

## 1. Key (laptop, PowerShell)

```powershell
ssh-keygen -t ed25519 -f $HOME\.ssh\a11studio_ai -C ai-agent@a11studio
scp $HOME\.ssh\a11studio_ai.pub a11studio-pro:
scp infrastructure/scripts/ai-debug.sh a11studio-pro:
```

No passphrase, so the agent can use it unattended. Protect the admin key with one.

## 2. User (server, root shell)

`from=` is the laptop's VPN address; change it if that changes.

```bash
useradd --uid 1100 --create-home --shell /bin/bash --groups systemd-journal aiagent

# root owns these, so the agent can't change its own restrictions
install -d -o root -g root -m 755 /home/aiagent/.ssh
echo "restrict,port-forwarding,permitopen=\"127.0.0.1:5432\",from=\"10.8.0.2\" $(cat /home/thcode/a11studio_ai.pub)" > /home/aiagent/.ssh/authorized_keys
chmod 644 /home/aiagent/.ssh/authorized_keys

sed -i 's/^AllowUsers .*/AllowUsers thcode deploy aiagent/' /etc/ssh/sshd_config.d/00-hardening.conf
sshd -t && systemctl reload ssh     # keep this session open until the new login works
```

## 3. Debug script (server, root shell)

Run again after changing the script in the repo.

```bash
install -o root -g root -m 755 /home/thcode/ai-debug.sh /usr/local/sbin/ai-debug
echo 'aiagent ALL=(root) NOPASSWD: /usr/local/sbin/ai-debug' > /etc/sudoers.d/aiagent
chmod 440 /etc/sudoers.d/aiagent && visudo -cf /etc/sudoers.d/aiagent
```

The script runs as root on arguments the agent chooses. Keep every argument validated, never pass
one to a shell, and never add a subcommand that can write, or that prints container environment
(`docker inspect` without a format does).

## 4. Database role

Follow the header of `infrastructure/scripts/ai-readonly-role.sql`.

## 5. SSH alias (laptop, `~/.ssh/config`)

```
Host a11studio-ai
    HostName 10.8.0.1
    User aiagent
    IdentityFile ~/.ssh/a11studio_ai
    IdentitiesOnly yes
```

## 6. Verify

```bash
ssh a11studio-ai "sudo ai-debug ps"                # works
ssh a11studio-ai "cat /opt/a11studio/.env"         # must fail
ssh a11studio-ai "docker ps"                       # must fail
```
