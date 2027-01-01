# Run it for a small team on one EC2 instance

For 5 to 8 people. Everything is in [`deploy/ec2/`](../deploy/ec2/).

> **Licence, in short.** `packages/backend` and `packages/common/native` in this
> repo are under AFFiNE's Enterprise licence
> ([`packages/backend/server/LICENSE`](../packages/backend/server/LICENSE)). We
> use them for development and testing only and do **not** deploy them. Production
> runs AFFiNE's official server image, unmodified, plus our web app (MIT) and our
> own service. The official server is free for up to **10 people** and 100 GB. More
> people need AFFiNE's paid plan.

## What runs

| Part           | What it is                                            | Reachable from outside                              |
| -------------- | ----------------------------------------------------- | --------------------------------------------------- |
| `caddy`        | HTTPS, our web app, and the routing below             | ports 80 and 443                                    |
| `affine`       | Official AFFiNE server 0.27.5                         | `/api`, `/graphql`, `/socket.io`, `/admin`, `/info` |
| `team-service` | Our own service ([`team-service/`](../team-service/)) | `/team-api`                                         |
| `postgres`     | Two databases, each with its own login                | no                                                  |
| `redis`        | Cache                                                 | no                                                  |

All other addresses go to our web app. That includes `/workspace/...`, which the
official server could also answer, but with AFFiNE's own web app. The price: links
to published pages show no title or summary when pasted into a chat, and asking
such a link for `text/markdown` does not work.

"Tasks only" limits what a person can do on screen. The AFFiNE server does not
enforce it, so use it for people you trust. View-only is enforced by the server.

## 1. AWS

- **Instance:** `t3.large` (2 vCPU, 8 GB), Ubuntu 24.04, x86_64. The memory limits
  in `compose.yml` add up to about 6 GB. This is a starting point, not a
  measurement: look at `docker stats` after a week. For a smaller and cheaper
  machine see "Small server" below.
- **Disk:** 60 GB gp3, encrypted. Backups on the same disk need roughly 13 times
  the size of your database and uploads (7 daily, 5 weekly, 1 in progress).
- **Security group, inbound:** 80 and 443 from anywhere; 22 from your own address
  only (or no 22 at all, with Session Manager). Port 80 is needed for the
  certificate.
- **Elastic IP**, so that the address survives a stop.
- **Metadata options:** IMDSv2 required, hop limit **1**. Containers then cannot
  use the instance's AWS role.
- **DNS:** an A record for your domain pointing at the Elastic IP. Create it before
  the first start.
- **Costs:** instance, disk, public IPv4 address, S3 and traffic. Check current AWS
  pricing.

Turn on automatic security updates, and install the tools:

```bash
sudo apt update && sudo apt install -y unattended-upgrades age curl unzip
# Docker: follow https://docs.docker.com/engine/install/ubuntu/ (includes compose)
# Only for S3 copies: the AWS CLI installer from AWS, which puts it in /usr/local/bin.
# The snap version is not found by the backup job.
```

### Small server (2 GB, for example `t4g.small`)

Enough for a small team. In a rehearsal on a PC with these limits and a copy of our
real board, everything together used about 900 MB. It has not run on a real 2 GB
instance yet, so watch `docker stats` in the first days.

1. Add a swap file, so that a short peak slows things down instead of stopping them:

   ```bash
   sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
   sudo mkswap /swapfile && sudo swapon /swapfile
   echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
   ```

2. In `.env`, remove the `#` in front of the eight lines under "Memory".
3. `t4g` has an ARM processor: build the images for `arm64` (step 2).

## 2. Build our images, not on the server

**Quick way**, when the repo is already set up on your PC ([INSTALL.md](INSTALL.md)).
It makes the web app and our own service for either processor type, in one file:

```bash
BUILD_TYPE=stable PUBLIC_PATH=/ yarn affine @affine/web build
./deploy/ec2/build-images.sh arm64       # amd64 for t3 and other Intel/AMD machines
scp affine-images-arm64.tar.gz ubuntu@SERVER:
ssh ubuntu@SERVER 'gunzip -c affine-images-arm64.tar.gz | sudo docker load'
```

The script prints the two names to put into `.env`. In Git Bash on Windows put
`MSYS_NO_PATHCONV=1` in front of the build command, and run the script in WSL.

**Clean way**, which builds the web app inside Docker:

Build on a PC or in CI with about 16 GB of memory. The bundler is heavy and would
compete with the live site for memory. Commit first, so that the version in the
name is true. Run in Linux, WSL or Git Bash, at the repo root:

```bash
TAG=$(git rev-parse --short HEAD)
docker buildx build -f deploy/ec2/web/Dockerfile --platform linux/amd64 \
  --build-arg GIT_SHA=$(git rev-parse HEAD) -t affine-web:$TAG --load .

docker save affine-web:$TAG | gzip | ssh ubuntu@SERVER 'gunzip | sudo docker load'
```

A private ECR repository also works; then put its full name in `WEB_IMAGE`.

Nothing special is needed for self-hosting: every production build also writes
`selfhost.html`, and that is the page Caddy serves. (`SELF_HOSTED=true` only
affects the development server.)

## 3. Put the kit on the server

```bash
tar -C deploy/ec2 --exclude=./data --exclude=./.env -czf kit.tgz .
scp kit.tgz ubuntu@SERVER:
ssh ubuntu@SERVER
sudo mkdir -p /opt/affine
sudo tar --no-same-owner -xzf kit.tgz -C /opt/affine
cd /opt/affine
sudo chmod +x scripts/*.sh backup/*.sh
sudo ./scripts/init.sh
```

`init.sh` writes `.env` with random passwords and makes AFFiNE's private key. It
never replaces an existing file.

Make the backup key pair **on your own PC**, not on the server:

```bash
age-keygen -o affine-backup-key.txt     # prints the public key, age1...
```

Keep that file in a password manager. **Without it no backup can be opened.**

Now fill in `.env` (`sudo nano .env`):

| Group   | Values                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain  | `DOMAIN`, `ACME_EMAIL`                                                                                                                      |
| Image   | `WEB_IMAGE` (for example `affine-web:1a2b3c4`)                                                                                              |
| Email   | Optional: `MAILER_HOST`, `MAILER_PORT`, `MAILER_USER`, `MAILER_PASSWORD`, `MAILER_SENDER`                                                             |
| Backups | `BACKUP_AGE_RECIPIENT` (the `age1...` key); optional: `BACKUP_S3_URI`, `BACKUP_S3_REGION`, `BACKUP_SLACK_WEBHOOK_URL`, `BACKUP_ALERT_EMAIL` |

Use mail port 465 if you can. On 587 the server switches to TLS only if the mail
server offers it. AWS blocks port 25. `MAILER_SECURE`, seen in older examples, is
not read by the server.

### Check the official image

`.env` pins the image by digest, so Docker refuses anything else. To check the
digest yourself:

```bash
sudo docker buildx imagetools inspect ghcr.io/toeverything/affine:0.27.5
# "Digest:" must equal the part after @ in AFFINE_IMAGE

AFFINE_IMAGE=$(sudo grep ^AFFINE_IMAGE= .env | cut -d= -f2-)
sudo docker run --rm --entrypoint cat "$AFFINE_IMAGE" /app/static/assets-manifest.json | grep gitHash
# "c74befc12", the commit of upstream's tag v0.27.5
```

## 4. First start

```bash
cd /opt/affine
sudo docker compose config --quiet                              # finds missing values
sudo docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile
sudo docker compose up -d
sudo docker compose ps                                          # wait for "healthy"
sudo docker compose logs affine-migrate                         # should end without an error
sudo ./scripts/create-owner.sh
```

Open `https://YOUR-DOMAIN` and sign in.

- **First owner.** AFFiNE's own setup page gives the server to whoever opens it
  first. Caddy therefore blocks `/api/setup`, and `create-owner.sh` does the same
  thing from inside the container. It works only while no account exists. The
  setup page itself still appears at `/admin/setup`, but cannot do anything.
- **Strangers cannot sign up.** `affine/config.json` sets `auth.allowSignup` and
  `auth.allowSignupForOauth` to `false`. No Google or other login is configured, so
  only email codes and passwords work. A value saved in the admin panel overrides
  this file, so do not switch "Allow new registrations" back on there.
- **Adding people.** Invite them from the workspace's member settings. An invitation
  creates their account, so they can then sign in with an emailed code even though
  sign-up is closed. Or: `/admin` → Accounts → **Add User**.
- **Demo accounts.** The server creates accounts with public passwords
  (`dev@affine.pro` and two more) only when `NODE_ENV` is `development`. The
  official image has `production` compiled in and `compose.yml` sets it as well.
  They could still arrive inside a copy of a development database: never load one
  here. `restore.sh` refuses a backup that contains them.
- **Nothing goes to AFFiNE.** The server runs on your machine and your data stays there.
  Usage tracking is removed from our web app, and `compose.yml` blocks the server from
  reaching affine.pro. Its admin panel therefore cannot announce new versions: check
  the AFFiNE releases page yourself.

## 5. Our own service and Slack

Slack messages, dashboards, access control and the task tools come from
`team-service/`. It runs beside AFFiNE and needs a workspace and an account first:

1. Its image comes from step 2 (`build-images.sh`). Set its name as
   `TEAM_SERVICE_IMAGE` in `.env`. To build it alone:
   `docker build --platform linux/arm64 -t team-service:1 team-service`.
2. Add an ordinary AFFiNE account for the bot (`/admin` → Accounts → **Add User**),
   invite it to the workspace and accept the invitation. It uses one of the 10 seats.
3. In `.env` set `AFFINE_BOT_EMAIL`, `AFFINE_BOT_PASSWORD` and `AFFINE_WORKSPACE_IDS`
   (the id is in the address: `https://<domain>/workspace/<id>/...`), and
   `COMPOSE_PROFILES=team`.
4. Run `sudo docker compose up -d`, then `sudo docker compose logs team-service`. It
   should say "watching boards".
5. Slack: create the app from the manifest in [team-service/README.md](../team-service/README.md),
   invite it to the channel, then enter the token and the channel name in AFFiNE under
   Settings → Integrations → Slack.

The bot sees what every member sees. Docs that are private to some people are never
posted to the channel.

### Buttons in Slack messages

Optional. Copy the _Signing Secret_ from the Slack app's Basic Information page
to `SLACK_SIGNING_SECRET` in `.env`, run `sudo docker compose up -d`, and switch on
_Interactivity_ in the Slack app with the address
`https://<your domain>/team-api/slack/interactions`.

### Pictures of the app's screens

Cards can have a **Screens** field: people pick the screens a task is about and
put numbered pins on them. The pictures come from a nightly job in the app's own
repository (`.github/workflows/app-screens-nightly.yml` there). To switch it on,
add two secrets to that repository:

- `SCREENS_URL`: the address of this server, `https://...`
- `SCREENS_TOKEN`: the value of `SCREENS_UPLOAD_TOKEN` in `.env`. An `.env` from
  before this feature has no such line: add one with `openssl rand -hex 32`, then
  run `sudo docker compose up -d`.

Only workspaces named in `AFFINE_WORKSPACE_IDS` see the pictures, not with `*`.
They are kept in our service's database, so they are in every backup: about
100 MB for 1,150 screens.

On a board, add the field once: open a card, **Add Property**, **Screens**.

## 6. Backups

Each backup is one encrypted file with both databases, uploaded files, AFFiNE's
private key, `.env` (which holds our service's key), our service's files, and the
kit's settings.

```bash
sudo cp systemd/* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now affine-backup-daily.timer affine-backup-weekly.timer
sudo systemctl start affine-backup@daily        # make one now; waits until done
journalctl -u affine-backup@daily -n 20
sudo ./backup/alert.sh daily                    # sends a test alert
```

- **When:** 02:00 UTC daily, Sunday 03:30 UTC weekly. Change it in the timer files.
- **Kept:** 7 daily and 5 weekly (`BACKUP_KEEP_DAILY`, `BACKUP_KEEP_WEEKLY`). Old
  ones are deleted only after the new one, and its S3 copy, passed all checks.
- **Why systemd timers** and not a container: a backup container would need control
  over Docker, which equals root on the machine. Timers also catch up after
  downtime, log to the journal, and raise the alert even if the job was killed.
- **Not covered:** no alert is sent if the whole server is down. Use an outside
  uptime check on `https://YOUR-DOMAIN/info` for that.

**Set up the S3 copy.** A backup on the same disk does not survive losing the disk.
Create a private bucket, attach a role with this policy to the instance, and set
`BACKUP_S3_URI`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject"],
      "Resource": "arn:aws:s3:::BUCKET/affine/*"
    }
  ]
}
```

The role cannot delete, so an intruder on the server cannot remove a copy; turn on
bucket versioning so that they cannot overwrite one either. Let a lifecycle rule
delete old copies. S3 does not know whether newer backups worked, so allow plenty of
time, for example 30 days for `affine/daily/` and 90 for `affine/weekly/`.

### Restore drill, every three months

Safe while people are working: it loads the backup into temporary databases, counts
what is in them, and removes them.

```bash
# from your PC; /dev/shm is memory, not disk
scp affine-backup-key.txt ubuntu@SERVER:/dev/shm/key.txt
# on the server
cd /opt/affine
sudo ls -t /var/backups/affine/daily | head -1
sudo ./backup/restore.sh --drill --identity /dev/shm/key.txt /var/backups/affine/daily/FILE
rm /dev/shm/key.txt
```

Compare the printed counts with what you expect.

### Real restore

On a **new server**, do steps 1 to 3, then:

```bash
sudo docker compose up -d postgres
sudo ./backup/restore.sh --identity /dev/shm/key.txt FILE
```

On a server that **already has data**, add `--overwrite-existing`. Without it the
script refuses. With it, the site is stopped, the current data is backed up first,
and the replaced databases and files are kept under other names. The script ends by
printing what to do next. Follow it: one step copies our service's key.

## Replacing an older AFFiNE on the same machine

`scripts/take-over.sh` moves everything from an AFFiNE that already runs on this
machine: accounts with their passwords, documents, comments and uploads. Nobody has
to sign up again, and the address can stay the same. The old one is stopped, not
deleted.

1. Do step 1 (swap file, tools) and load the images (step 2). Put this kit in its own
   folder, run `sudo ./scripts/init.sh` and fill in `.env`, also the three
   `AFFINE_BOT_...` and `AFFINE_WORKSPACE_IDS` lines. The script makes the bot account.
   Without a domain, see `SCHEME` in `.env`.
2. `sudo ./scripts/take-over.sh check` only looks. The names of the old containers and
   folder are at the top of the script.
3. `sudo ./scripts/take-over.sh go` makes the switch. It compares accounts, passwords,
   documents and uploads before the new site starts. If a step fails, the old site
   comes back by itself. In a rehearsal on a PC the site was away for 55 seconds.
4. `sudo ./scripts/take-over.sh back` returns to the old site at any time. What people
   wrote in the new one since the switch is then not in the old one.

## 7. Updating

**Our web app** (seconds of downtime): build and load the new image, change
`WEB_IMAGE`, then `sudo docker compose up -d caddy`. To go back, put the old value
back and run the same command.

**The AFFiNE server** (some minutes): the web app and the server must come from the
same AFFiNE release. Merge that release into this repo first, build the web app from
it, and try both together.

```bash
sudo ./backup/backup.sh manual
sudo docker compose stop caddy affine
sudo nano .env                      # new AFFINE_IMAGE (tag and digest) and WEB_IMAGE
sudo docker compose up -d           # runs the database migrations first
```

**Going back** to an older AFFiNE server needs the older database too, because
migrations only go forward. Put the old values back in `.env`, then:

```bash
sudo docker compose up -d postgres
sudo ./backup/restore.sh --overwrite-existing --identity /dev/shm/key.txt \
  /var/backups/affine/manual/FILE
sudo docker compose up -d
```

Everything written since that backup is lost from the live site (it stays in the
replaced databases).

**Postgres, Redis, Caddy:** change the pinned version in `compose.yml` or
`web/Dockerfile`. Stay on Postgres 16: a new major version cannot read the old data
folder. Manual backups are never deleted automatically; remove old ones by hand.

## If something is wrong

| Symptom                              | Look at                                                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| No certificate                       | DNS record, port 80 in the security group, `docker compose logs caddy`                                                         |
| `affine` never starts                | `docker compose logs affine-migrate`                                                                                           |
| No emails                            | `docker compose logs affine`, then the `MAILER_*` values. Passwords still work without email                                   |
| Invitations fail                     | Seats: 10 people per workspace, our service's account included                                                                 |
| `/team-api` answers 502              | Our service is not running                                                                                                     |
| A changed `.env` value has no effect | `docker compose up -d` (a plain `restart` keeps the old values). Database passwords: see the top of `postgres/10-databases.sh` |
