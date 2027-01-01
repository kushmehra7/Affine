# Set up for local development

This runs the code in this repo, including AFFiNE's backend. That backend may be
used for development and testing only
([licence](../packages/backend/server/LICENSE)). To run it for a team, see
[DEPLOY-EC2.md](DEPLOY-EC2.md).

## 1. Tools

| Tool    | Version                                                  | Note                                                      |
| ------- | -------------------------------------------------------- | --------------------------------------------------------- |
| Node.js | 22 (see [`.nvmrc`](../.nvmrc))                           | Yarn 4 comes with the repo, through Corepack              |
| Rust    | 1.97.1 ([`rust-toolchain.toml`](../rust-toolchain.toml)) | Install [rustup](https://rustup.rs); it picks the version |
| Docker  | any recent                                               | For Postgres, Redis and a test mailbox                    |

- **Windows:** also install the Visual Studio Build Tools with "Desktop development
  with C++". Turn on Developer Mode and run `git config --global core.symlinks true`
  **before** cloning. Docker can run inside WSL.
- **Linux (Debian, Ubuntu):** `sudo apt install build-essential clang cmake pkg-config`

## 2. Database, Redis and mailbox

These ports avoid other projects. The passwords are for this PC only.

```bash
docker run -d --name affine-dev-pg -p 127.0.0.1:5436:5432 \
  -e POSTGRES_USER=affine -e POSTGRES_PASSWORD=affine -e POSTGRES_DB=affine \
  -v affine-dev-pg:/var/lib/postgresql/data pgvector/pgvector:pg16
docker run -d --name affine-dev-redis -p 127.0.0.1:6386:6379 redis:7.4-alpine
docker run -d --name affine-dev-mail -p 127.0.0.1:1036:1025 -p 127.0.0.1:8036:8025 \
  -e MP_SMTP_AUTH_ACCEPT_ANY=1 -e MP_SMTP_AUTH_ALLOW_INSECURE=1 axllent/mailpit
```

With Docker inside WSL, run these in a WSL terminal and keep it open: WSL stops the
containers when nothing uses it. All emails appear at <http://localhost:8036>.

## 3. Install and build

At the repo root:

```bash
corepack yarn install
cd packages/backend/native
corepack yarn napi build --no-const-enum
cd ../../..
```

The second command compiles the Rust part and is slow the first time. Repeat it
after changing anything in `packages/backend/native`.

## 4. Settings

Two files in `packages/backend/server`. Git ignores both.

`.env`:

```ini
DATABASE_URL="postgres://affine:affine@localhost:5436/affine"
REDIS_SERVER_HOST=localhost
REDIS_SERVER_PORT=6386
MAILER_HOST=127.0.0.1
MAILER_PORT=1036
MAILER_USER=dev
MAILER_PASSWORD=dev
MAILER_SENDER="noreply@example.com"
MAILER_IGNORE_TLS=true
LISTEN_ADDR=127.0.0.1
```

`config.json`: the server does not start without it, and invitations fail with
"invite subject hash salt is required" without the key. Create it once, from
`packages/backend/server`:

```bash
node -e "const fs=require('fs'),{privateKey}=require('crypto').generateKeyPairSync('ec',{namedCurve:'prime256v1'});fs.writeFileSync('config.json',JSON.stringify({deployment:{type:'cloud'},server:{name:'AFFiNE local development'},indexer:{enabled:true,'provider.type':'embedded'},crypto:{privateKey:privateKey.export({type:'sec1',format:'pem'})}},null,2),{flag:'wx'})"
```

It refuses to replace an existing file, because stored secrets such as a Slack token
can only be read with the same key. `cloud` is AFFiNE's own development mode. It is
not a way to run production.

## 5. Create the tables

From `packages/backend/server`, now and after every pull that adds a migration:

```bash
corepack yarn prisma migrate deploy
corepack yarn data-migration run
```

Never point these at a production database: `data-migration` runs the server's code
in development mode.

## 6. Start

**Server**, in `packages/backend/server`:

```bash
# Linux, macOS, Git Bash
NODE_ENV=development AFFINE_ENV=dev AFFINE_SERVER_EXTERNAL_URL=http://localhost:8080 \
  corepack yarn r ./src/index.ts
```

```powershell
# Windows PowerShell
$env:NODE_ENV='development'; $env:AFFINE_ENV='dev'
$env:AFFINE_SERVER_EXTERNAL_URL='http://localhost:8080'
corepack yarn r ./src/index.ts
```

**Web app**, in a second terminal at the repo root:

```bash
corepack yarn dev -p @affine/web
```

Open <http://localhost:8080>. The server is at <http://127.0.0.1:3010>.

Sign in as `dev@affine.pro` with password `dev`, or as `pro@affine.pro` / `pro` and
`team@affine.pro` / `team`. The server creates these at every start in development
mode. They are administrators and their passwords are public, so keep the server and
the web app on this PC, as the settings above do.

Our own service has its own instructions in [`team-service/`](../team-service/).
Claude's task tools: [task-mcp.md](task-mcp.md).

## If something is wrong

| Message                                         | Fix                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| `failed to locate config file`                  | Step 4, `config.json`                                                                 |
| `invite subject hash salt is required`          | `crypto.privateKey` is missing from `config.json`                                     |
| `Cannot find module './server-native.x64.node'` | Step 3, build the Rust part                                                           |
| Connection refused on 5436 or 6386              | The containers stopped: `docker start affine-dev-pg affine-dev-redis affine-dev-mail` |
