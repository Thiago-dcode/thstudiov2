---
name: prod-debugging
description: >-
  Read and debug the TH Studio production server as the restricted `aiagent` user: container
  status, logs, queue counts, system journal and read-only database queries. Use when asked to
  check prod, investigate an error, outage, stuck job or unhealthy container, or to read
  production logs or data. Also covers rebuilding that access.
---

# Production debugging

## Rules

- Connect with `ssh a11studio-ai`. Never use `a11studio-pro` / `thcode`: that is the human admin.
- You can read, not change. Anything needing admin (restart, deploy, config, data fix) goes to the
  user as a command to run, with what it does.
- Logs can hold personal data and tokens. Quote only the lines you need, and never copy them into
  the repo, an issue or a PR.
- Do not try to get around a refusal. It is the intended limit.

## Commands

Run each as `ssh a11studio-ai "<command>"`.

| Command | Shows |
| --- | --- |
| `sudo ai-debug ps` | containers, health, image tag (the deployed commit) |
| `sudo ai-debug health` | restart counts and OOM kills |
| `sudo ai-debug stats` | CPU and memory per container |
| `sudo ai-debug queues` | BullMQ wait / active / delayed / failed per queue |
| `sudo ai-debug logs <service> [since] [lines]` | stdout of `nginx`, `api`, `web`, `worker`, `postgres`, `redis`, `alloy`. Defaults: `1h`, `300` |
| `sudo ai-debug applog <api\|web\|worker\|dbcli\|opscli> [file] [lines]` | app log files; without a file, lists them |
| `journalctl --since "1 hour ago"` | system journal: sshd, sudo, systemd, kernel |
| `df -h`, `free -m`, `uptime` | host disk, memory, load |

## Running operations

Operational commands (backup and restore, seeds, Stripe, S3, thumbnails, SEO requeue) are opscli:
`./infrastructure/scripts/opscli-prod.sh <command>` (e.g. `db:backup`, `db:restore latest --allow-production`).
Migrations are `./infrastructure/scripts/dbcli-prod.sh migrate`. Both need admin, so give them to the
user as a command to run. opscli audit lines are in `applog opscli` (backups and seeds logged under
`dbcli` before the ops-cli change).

## Database

Open a tunnel, then connect to `localhost:55432` as `ai_readonly` (ask the user for the password):

```bash
ssh -N -L 55432:127.0.0.1:5432 a11studio-ai
```

Secret and contact columns are not granted, so name the columns you select; `SELECT *` fails on
those tables. There is no Redis tunnel: Redis has no auth, so a tunnel would allow writes.

## Where to start

1. `ps` and `health`: is something unhealthy, restarting or OOM-killed?
2. `queues`: failed or piling-up jobs.
3. `logs <service> 30m`, then `applog` for older days.
4. `journalctl`: did someone run something on the host just before it started?

Compare the first error's timestamp with deploys (image tag) and `sudo` entries in the journal.

## Rebuilding the access

Read [references/setup.md](references/setup.md).
