# Team service

Slack notifications, task dashboards, access control and task tools for AI
assistants (MCP), as a separate service next to an **unmodified** AFFiNE 0.27.5
server. It uses AFFiNE's public API and sync protocol only. It does not read
AFFiNE's database and contains no code from AFFiNE's `packages/backend` or
`packages/common/native`.

```text
browser ── https://docs.example.com ── reverse proxy ─┬─ /            → AFFiNE
AI assistant ── /team-api/mcp ────────────────────────┴─ /team-api/   → team-service ── its own Postgres
                                                                         │   │
                                          bot account + caller's session ┘   └── Slack
```

## What it can and cannot promise

- **"Tasks only" is a limit on screen, not a security boundary.** The app shows
  such a person a readonly page with editable cards. AFFiNE's server still
  accepts other edits from them. For a real limit use a role on the doc (see
  [View-only people](#view-only-people)).
- **The AFFiNE owner is needed once.** They name the service admins, who then run
  everything here except choosing admins and the view-only requests. Inviting and
  removing members stays with the owner in AFFiNE, who can also hand over the
  workspace there without a licence.
- **Service admins are admins of this service only.** They can change Slack,
  dashboards and access here. Their role in AFFiNE does not change.
- **Slack messages are sent at most once.** If the service dies while a message
  is on its way, it is not sent again.
- **Only boards the bot can read are known.** Private docs are missing from
  dashboards, summaries and `list_tasks` until somebody shares them with the bot.
- **Slack tables were tested against Slack's documentation and a fake, not against
  Slack itself.** If Slack refuses them, the same summary is sent as text.

## Which boards count

A database is a task board if it has a select column called Status, State or
Stage, or a kanban view grouped by a select column. Without a status nobody could
tell open from done. The other columns are found by type and name. Case, spaces,
`_` and `-` do not matter: "DeadLine", "dead line" and "DEADLINE" are the same.

| For               | Column                                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Assignees         | a **Member** column (one with "assign", "owner" or "responsible" in its name first)                                                                                                                                                                                                                        |
| Assignees by name | without a Member column: a select or multi-select whose whole name is Assigned, Assigned to, Assignee(s), Owner(s), Responsible or Responsible person, also after Work, Task, Card, Issue, Bug, Ticket or Item ("Work Assigned to"). "Created by", "Assigned by", "Reviewer" and "Owner team" do not count |
| Due date          | a date column with the word "due" or "deadline", or a single one called "Date"                                                                                                                                                                                                                             |
| Priority          | a select called Priority, Priority level or Task priority. Order: Urgent, High, Mid/Medium, Low, other words, none                                                                                                                                                                                         |
| Progress          | a progress column, or a number column called Progress. In percent                                                                                                                                                                                                                                          |

### Names instead of members

On a board that lists people by name, the service works out which member a name
means. This creates no accounts, invitations or roles.

1. What an admin chose always wins, also "this is nobody here".
2. Otherwise the name must fit exactly one member: the full name, or for a single
   word the first name. Case, spaces and Sir, Ma'am, Madam, Ji, Mr, Mrs, Ms, Miss,
   Dr, Shri and Smt are ignored. Guests and the bot are left out.
3. If two members fit, nobody is chosen. "Alex" is unclear as soon as there are two
   members with that first name, also if one of them is only called "Alex".

A matched name is the person everywhere: own figures, messages, access and
`assignee: "me"`. An unmatched name still appears by name in dashboards and channels,
without messages. Matches are worked out when they are needed, so a corrected match
also counts for the past, and **a new member with the same first name can end an
automatic match**. Fix important names by hand. People can change their own name in
AFFiNE, which is another reason to do so.

## Setup

### 1. The bot account

1. Create an ordinary AFFiNE account, for example `tasks-bot@example.com`, with a
   long random password. It takes one of the seats.
2. As the workspace owner, invite it as a member.
3. Sign in to AFFiNE as the bot once and accept the invitation under
   notifications. Then sign out.
4. To include a private doc, give the bot the role Reader in the doc's share
   menu. Its cards are then shown only to people who may open the doc.

By default every member, so also the bot, may edit docs. The service never writes
with this account. Protect its password like that of any other member.

### 2. The service

Needs Node 22 and Postgres 14 or newer.

```sh
cp .env.example .env          # every variable is explained there
openssl rand -base64 32       # TEAM_SERVICE_ENCRYPTION_KEY
docker build -t team-service .
docker run -d --env-file .env --network <affine network> --name team-service team-service
```

Create an empty database and a user that owns it. The service applies
`migrations/*.sql` when it starts (`npm run migrate` does only that). It needs
outgoing access to AFFiNE, Postgres and `slack.com`.

Without Docker: `npm ci --ignore-scripts && npm run build && npm start`.

### 3. The reverse proxy

`/team-api` must be served from the same domain as AFFiNE, because the browser
sends the AFFiNE session cookie with it. Publish the service only through the
proxy. For nginx:

```nginx
location /team-api/ {
  proxy_pass http://team-service:8787;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
}
```

`TRUST_PROXY_HOPS` is the number of proxies in front, 1 here.

### 4. The Slack app

Create an app at <https://api.slack.com/apps> → _From a manifest_:

```yaml
display_information:
  name: AFFiNE tasks
features:
  bot_user:
    display_name: AFFiNE tasks
    always_online: false
oauth_config:
  scopes:
    bot:
      - chat:write # messages to channels and people
      - channels:read # find public channels, list their members
      - groups:read # the same for private channels the app is in
      - users:read # names, titles, time zones
      - users:read.email # match people with AFFiNE members
settings:
  interactivity: # only for buttons, needs SLACK_SIGNING_SECRET
    is_enabled: true
    request_url: https://<your domain>/team-api/slack/interactions
  org_deploy_enabled: false
  socket_mode_enabled: false
  token_rotation_enabled: false
```

Install it, invite it to the channel (`/invite @AFFiNE tasks`) and save the bot
token (`xoxb-…`) in the settings. It needs no event address and no other scope.

#### Buttons

With the app's _Signing Secret_ (Basic Information page) in
`SLACK_SIGNING_SECRET`, personal messages get buttons: **Mark done** on task
updates, a list to do the same under the personal summary, **Approve** and
**Reject** on requests. An app that exists already also needs _Interactivity_
switched on, with the address from the manifest above.

The bot makes the change, because Slack knows no AFFiNE session. So the service
checks at the moment of the press: Slack's signature, that the Slack account
belongs to exactly one member, and that AFFiNE lets this member edit the board.
Only the creator of a card can approve, as in the app. The history names the
person, not the bot.

Everybody in the Slack channel can read the summary, also people who are not in
AFFiNE. Only docs that all members may read are included.

## HTTP API

All addresses start with `/team-api/v1/workspaces/:workspaceId`. The browser's
AFFiNE cookie says who is calling; ids in a request never do.

Requests other than `GET` need the header `X-Team-Api: 1` and come from
`PUBLIC_URL` (the browser sends `Origin` by itself). Bodies are JSON; unknown
fields are refused. In `PATCH`, fields that are left out stay as they are.

Errors have the shape `{ "error": { "code": string, "message": string } }`. The
message can be shown to people.

| Status | Codes                        | Meaning                                                     |
| ------ | ---------------------------- | ----------------------------------------------------------- |
| 400    | `BAD_REQUEST`, `SLACK_ERROR` | The input is wrong, or Slack refused it                     |
| 401    | `UNAUTHENTICATED`            | No valid AFFiNE session                                     |
| 403    | `FORBIDDEN`, `CROSS_SITE`    | Not allowed                                                 |
| 404    | `NOT_FOUND`                  | Unknown address, or a workspace this service does not serve |
| 429    | `TOO_MANY_REQUESTS`          | See the header `Retry-After`                                |
| 503    | `UNAVAILABLE`, `SLACK_ERROR` | AFFiNE or Slack did not answer                              |

### The caller

`GET /me`

```ts
{
  userId: string;
  name: string;
  isOwner: boolean;
  isServiceAdmin: boolean; // true for the owner too
  // Show this person a readonly page with editable cards. A limit on screen,
  // NOT a security boundary: AFFiNE still accepts other edits from them.
  tasksOnly: boolean;
  access: string[];        // allowed actions, e.g. "dashboard.viewTeam"
}
```

If the access cannot be determined the answer is an error (401, 403, 404 or 503),
never a guess. The app should then stay readonly.

### Slack

| Request                    | Action needed                                        | Body                                                                             | Answer                    |
| -------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------- |
| `GET /slack/settings`      | `slack.configure`                                    |                                                                                  | `SlackSettings`           |
| `PATCH /slack/settings`    | `slack.configure`                                    | `Partial<SlackSettings>` without `hasBotToken`, plus `botToken?: string \| null` | `SlackSettings`           |
| `POST /slack/test-message` | `slack.configure`                                    |                                                                                  | `{ sent: true }`          |
| `GET /slack/members`       | `slack.viewPeople`                                   |                                                                                  | `SlackMember[]`           |
| `POST /slack/members/sync` | `slack.viewPeople`; `slack.configure` with a channel | `{ channel?: string \| null }`                                                   | `SlackMember[]`           |
| `PUT /slack/links/:userId` | `slack.configure`                                    | `{ slackUserId: string \| null }`                                                | `{ userId, slackUserId }` |
| `GET /slack/preference`    | `slack.personal`                                     |                                                                                  | `SlackPreference`         |
| `PATCH /slack/preference`  | `slack.personal`                                     | `Partial<SlackPreference>`                                                       | `SlackPreference`         |

```ts
interface SlackSettings {
  enabled: boolean; // default false
  hasBotToken: boolean; // the token itself is never returned
  summaryChannelId: string | null; // accepts an id, "name" or "#name"; returns the id
  updatesChannelId: string | null; // the same; null: no channel for updates
  timezone: string; // default "Asia/Kolkata"; shared with the reports
  morningTime: string; // "09:00"
  eveningTime: string; // "18:00"
  morningEnabled: boolean;
  eveningEnabled: boolean;
  dmSummaryEnabled: boolean; // personal summaries
  dmTaskUpdatesEnabled: boolean; // messages to assignees when a card changes
  channelShows: 'high' | 'all'; // open tasks the channel names; default "high"
  daysOff: number[]; // no summaries on these days, 1 = Monday to 7 = Sunday; default []
}
interface SlackPreference {
  slackUserId: string | null; // null: matched by email
  taskUpdates: boolean;
  morningSummary: boolean;
  eveningSummary: boolean;
}
interface SlackMember {
  slackUserId: string;
  name: string;
  displayName: string | null;
  email: string | null;
  title: string | null;
  avatarUrl: string | null;
  timezone: string | null;
  affineUserId: string | null; // null: no member with this email or link
  affineName: string | null;
  linked: boolean; // true: matched by a link; false: by email, or no match
}
```

`botToken: null` or `""` removes the stored token. A new token is tried with Slack
before it is saved. People can only choose a `slackUserId` with their own email
address; for others an admin uses `PUT /slack/links/:userId`. Reading people from
Slack creates no accounts, invitations or roles.

Summaries go out every day, weekends included, unless `daysOff` names days. After a
restart one is still sent up to two hours late. A changed schedule never sends one
that is already past.

| Summary           | Content                                                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Morning, channel  | a table per person with the open High (and Urgent) tasks: task, status, progress. The others are counted per person. With `channelShows: "all"` every open task, with its priority |
| Morning, personal | all own open tasks: task, priority, status, progress, due. Sorted by priority, then status in the order of the board, then progress (highest first)                                |
| Evening, channel  | tasks completed today: task, by whom, priority, previous status                                                                                                                    |
| Evening, personal | own tasks completed today, and the ones still open                                                                                                                                 |

If no open task has a priority, the channel shows all of them, because "High only"
would show nothing. Tables are cut at Slack's limits (50 blocks, 100 rows, 10,000
characters) and say how much is missing. Every message also has a text version, for
notifications and for Slack workspaces that refuse tables.

### Dashboards

| Request                   | Action needed                                                      | Input                                                                                                                    | Answer           |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| `GET /reports/tasks`      | `dashboard.viewTeam`, or `dashboard.viewOwn` for one's own figures | query `from`, `to` (ISO dates, `to` exclusive, 400 days at most), `assigneeId?` (a member id or `name:<text>`), `docId?` | `TaskReport`     |
| `GET /reports/settings`   | one of the two                                                     |                                                                                                                          | `ReportSettings` |
| `PATCH /reports/settings` | `dashboard.configure`                                              | `Partial<ReportSettings>`                                                                                                | `ReportSettings` |

```ts
interface ReportSettings {
  doneStatuses: string[]; // default ["Done", "Completed", "Closed"]; Slack uses them too
  timezone: string;
}
interface TaskReport {
  scope: 'team' | 'own';
  trackedSince: string | null; // nothing is known about closings before this
  totals: {
    // Now:
    open: number;
    overdue: number;
    unassigned: number;
    // In the period:
    closed: number;
    created: number;
    avgCloseHours: number | null;
    onTimeRate: number | null; // 0 to 1, of closed cards with a due date
  };
  people: {
    userId: string; // `name:<text>` for a name without a member
    matched: boolean; // false: such a name
    name: string;
    avatarUrl: string | null;
    open: number;
    closed: number;
    overdue: number;
    avgCloseHours: number | null;
    onTimeRate: number | null;
  }[];
  days: { date: string; created: number; closed: number }[]; // every local day
  statuses: { status: string; count: number }[]; // now
  closedCards: {
    // newest 1000
    docId: string;
    cardId: string;
    title: string;
    assigneeIds: string[]; // at closing time; can hold `name:<text>`
    assigneeNames: string[]; // the same people, to show
    priority: string | null;
    previousStatus: string | null; // right before it was closed
    deleted: boolean;
    closedAt: string;
    closeHours: number | null;
    onTime: boolean | null;
  }[];
}
```

How it counts:

- Cards that are done when first seen are never "closed in the period".
- Reopened cards stop counting. Deleted cards that were done keep counting and
  are marked `deleted`.
- Credit and "on time" follow the assignees and due date at closing time. A task
  is on time until the end of its due day in the workspace's time zone.
- A shared card counts for each assignee, and once in `totals`.
- A changed list of done statuses is applied to the recorded history as well.
- `closeHours` is `null` for cards that existed before tracking, unless the
  editor stored their creation time.
- Docs that the caller cannot open in AFFiNE are left out. For deleted docs the
  last known roles decide.

### Access

Owner and service admins, except where noted.

| Request                    | Body                                              | Answer                                                |
| -------------------------- | ------------------------------------------------- | ----------------------------------------------------- |
| `GET /access`              |                                                   | `ModuleAccess[]`                                      |
| `PUT /access/:key`         | `{ allowedRoles, allowedUserIds, deniedUserIds }` | the action                                            |
| `DELETE /access/:key`      |                                                   | the action with its default                           |
| `GET /admins`              |                                                   | `{ userIds: string[] }` without the owner             |
| `PUT /admins` (owner only) | `{ userIds: string[] }`, replaces the list        | `{ userIds }`                                         |
| `GET /tasks-only`          |                                                   | `{ userIds: string[] }`                               |
| `PUT /tasks-only`          | `{ userIds: string[] }`, replaces the list        | `{ userIds }`                                         |
| `GET /status`              |                                                   | `{ watching, trackedSince, lastSyncedAt, boardDocs }` |

```ts
interface ModuleAccess {
  module: string;
  label: string;
  actions: {
    key: string;
    label: string;
    description: string | null;
    allowedRoles: ('Owner' | 'Admin' | 'Collaborator' | 'External')[];
    allowedUserIds: string[];
    deniedUserIds: string[];
    isDefault: boolean;
  }[];
}
```

Denied people win over everything. Then named people, service admins and roles are
allowed. Everything else, also an unknown action or role, is refused. The owner
cannot be denied. Choosing service admins, access and the tasks-only list are not
actions that can be given away.

**People who leave the workspace** lose everything at once, because AFFiNE refuses
them before any list is looked at. They stay on the lists until somebody removes
them; new entries have to be members. **If they join again with the same account,
their old entries count again at once**, also as service admin. Remove people who
left from `/admins` if they should not get that back.

The tasks-only list takes every member except the owner. AFFiNE Admins and service
admins can be on it too: their app then shows readonly pages with editable cards,
and they keep their other rights.

#### Adding a module

Declare its actions in `src/access/registry.ts`:

```ts
.register({
  module: 'crm',
  label: 'Customers',
  actions: [
    { key: 'crm.view', label: 'See customers', defaultRoles: ['Owner', 'Admin'] },
  ],
})
```

and check them in its route in `src/http/routes.ts`:

```ts
route('GET', '/customers', async caller => {
  await need(caller, 'crm.view');
  return customers.list(caller.workspaceId);
});
```

It then appears in `GET /access` and in the caller's `access`. A database table
goes into a new file `migrations/002_….sql`. Applied files must not be changed.

### Cards: comments, history and change requests

The types are in `src/cards/service.ts`. A doc or card the person cannot open
answers 404, the same as an unknown one.

| Request                               | Who                                               | Input                                                                             | Answer                            |
| ------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------- |
| `GET /cards/:docId/:cardId/activity`  | everybody who can read the doc                    | query `before?`: the `next` of the answer before                                  | `Activity`, newest first, 50 each |
| `POST /cards/:docId/:cardId/comments` | who may comment in AFFiNE and has `cards.comment` | `{ body, mentions?: string[] }`, 5000 characters at most                          | the comment                       |
| `PATCH /comments/:id`                 | the author                                        | `{ body, mentions? }`                                                             | the comment                       |
| `DELETE /comments/:id`                | the author, service admins                        |                                                                                   | the comment, without its text     |
| `POST /cards/:docId/:cardId/requests` | who may edit the doc, but not this field          | `{ columnId, value, reason? }`; `value` as the board stores it, `null` empties it | `ChangeRequest`                   |
| `GET /requests`                       | everybody, for themselves                         |                                                                                   | `{ toDecide, own, people }`       |
| `POST /requests/:id/decision`         | the deciders                                      | `{ approve: boolean, reason? }`                                                   | `ChangeRequest`                   |
| `DELETE /requests/:id`                | the person who asked                              |                                                                                   | `ChangeRequest`                   |
| `GET /protected-fields`               | service admins                                    |                                                                                   | `{ dueDate, names, available }`   |
| `PUT /protected-fields`               | service admins                                    | `{ dueDate: boolean, names: string[] }`                                           | the same                          |

`GET /me` also has `protectedFields` and `requestsToDecide`.

**Protected fields** are the due date, unless switched off, and every column named
in `names`. Only the creator of a card changes them, also when they are empty.
Everybody else files a request. The creator decides; if they left or are unknown,
the workspace owner and the service admins do. An approval is written with the
session of the person who approves. The status, text and file columns cannot be
protected. Text is edited letter by letter, so the app could not ask first.

**Changes past the app**, for example from the desktop app, are put back by the bot
and filed as a request. AFFiNE tells the service who made each change, from their
signed-in session. The new value stays in these cases:

- the service was not running or not connected at that moment;
- the creator changed something on the same board within the same few seconds;
- the bot may only read the board. The request is still filed, and rejecting it puts
  the old value back;
- the card is new, or a column was added, converted or removed.

So this protects against mistakes and habits, not against somebody determined.
The history shows every change either way.

**History** starts when the service first sees a card. When several people changed
the same board within a few seconds, `actorIds` names all of them: it was one of
them. An empty list means unknown. Changes inside text and files are noted for text
columns (shortened) and not for files or the page of a card.

### Screens

Pictures of the product's screens, for the Screens field of the app. Only
workspaces that `AFFINE_WORKSPACE_IDS` names can use them.

| Route                       | Who            | Body                                                    | Answer                         |
| --------------------------- | -------------- | ------------------------------------------------------- | ------------------------------ |
| `GET /screens`              | members        |                                                         | `{ sets, screens, canRename }` |
| `GET /screens/images/:hash` | members        |                                                         | the PNG, which may be cached   |
| `POST /screens/keep`        | members        | `{ images: string[] }`, before they are put on a card   | `{ kept: true }`               |
| `PATCH /screens`            | service admins | `{ product, key, title }`, `null` for the original name | `{ renamed: true }`            |

The nightly job has no AFFiNE account. It sends `Authorization: Bearer
<SCREENS_UPLOAD_TOKEN>` to three routes outside `/workspaces`, and that token
opens nothing else:

| Route                                    | Body                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------- |
| `POST /team-api/v1/screens/missing`      | `{ images }`: answers which of these checksums are new                |
| `PUT /team-api/v1/screens/images/:hash`  | a PNG of 3 MB at most; `:hash` is its SHA-256                         |
| `PUT /team-api/v1/screens/sets/:product` | `{ commit, takenAt, screens: [{ key, area, title, image, stale? }] }` |

- A set is shown when all its pictures are here, never in part.
- A set with less than half of the screens of the one before is refused, unless
  it has `allowShrink: true`.
- `stale` marks a picture the job could not draw again. A newer one stays.
- A picture that nobody picked is deleted 30 days after it was last current.
- The card keeps the name, area, picture and pins itself, so it still makes
  sense when the screen is changed or removed.

### Names on boards

Owner and service admins. See [Names instead of members](#names-instead-of-members).

| Request                         | Input                                                                             | Answer                                                    |
| ------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `GET /assignee-names`           |                                                                                   | `AssigneeName[]`                                          |
| `PUT /assignee-names`           | body `{ name: string; userId: string \| null }`; `null`: this name is nobody here | `AssigneeName[]`                                          |
| `DELETE /assignee-names?name=…` |                                                                                   | `AssigneeName[]`, the name is matched automatically again |

```ts
interface AssigneeName {
  name: string; // as on the board
  userId: string | null;
  userName: string | null;
  source: 'auto' | 'manual' | 'none'; // manual with userId null: chosen to be nobody
  candidates: { userId: string; name: string }[]; // with "none": two or more fit, or nobody
}
```

The list has the names from boards that the caller can open, and every name somebody
decided about. Case and spacing do not matter in `name`.

### View-only people

AFFiNE has a role for each person and doc. On the official server without a
licence, the owner can set it to Reader, and the server then refuses that person's
edits to this doc. These requests set the same role as the share menu, for many
docs, with the owner's own session:

| Request (owner only)        | Input                                                                           | Answer                                                                |
| --------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `GET /view-only`            |                                                                                 | `{ userId: string; docs: number }[]`, how many docs were changed here |
| `GET /view-only/:userId`    |                                                                                 | `{ docIds: string[] }` changed here                                   |
| `POST /view-only/:userId`   | body `{ docIds?: string[]; after?: string \| null }`, all docs without `docIds` | `ViewOnlyResult`                                                      |
| `DELETE /view-only/:userId` | query `after?`                                                                  | `ViewOnlyResult`, gives the old roles back                            |

```ts
interface ViewOnlyResult {
  changed: number;
  alreadyDone: number; // alreadyViewOnly + notEditable + changedSince
  ownDocs: string[]; // created by this person, left alone
  failed: { docId: string; reason: string }[];
  skipped: {
    alreadyViewOnly: number;
    notEditable: number; // may only comment, or cannot open it; private docs stay private
    own: number;
    failed: number;
    changedSince: number; // only with DELETE: another role was chosen, or the doc is gone
  };
  remaining: number; // docs after this step
  next: string | null; // send it as `after` to go on; null: every doc had its turn
}
```

A request handles 200 docs. Repeat it with `after: next` until `next` is `null`, and
add up the numbers: they are for one step. Docs that failed are not tried again
within the same walk; start again without `after` for that. At most 10 of these
requests a minute are allowed, then the answer is 429 with `Retry-After`.

Tell the owner what this is not:

- It is not a role for the workspace. **New docs are open to everybody again**
  until the request is repeated.
- The person can still create docs and change the workspace's list of docs, for
  example titles.
- Every member who may manage a doc (the default for docs) can give the role back.
- The person keeps Reader on a doc that is made private later. Remove them in its
  share menu, or undo view-only first.

### MCP tokens

Everybody manages their own.

| Request                  | Body                                                                                                | Answer                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /mcp/tokens`        |                                                                                                     | `McpToken[]`                                                                   |
| `POST /mcp/tokens`       | `{ name: string; scope?: 'read' \| 'read_write'; expiresInDays?: 1–180 }`, by default `read` and 90 | 201, `McpToken & { token: string; url: string }`; the token is shown only here |
| `DELETE /mcp/tokens/:id` |                                                                                                     | `McpToken & { affineSessionEnded: boolean }`                                   |

```ts
interface McpToken {
  id: string;
  name: string;
  scope: 'read' | 'read_write';
  hint: string; // last characters
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  status: 'active' | 'expired' | 'revoked';
}
```

**Text to show before a token is created:** "The assistant will act as you in this
workspace's task boards. For this the team service opens a separate AFFiNE session
in your name. It ends when you revoke the token."

## MCP

`POST /team-api/mcp` with `Authorization: Bearer tsmcp_…` (streamable HTTP without
sessions). For Claude Code:

```sh
claude mcp add --transport http affine-tasks https://docs.example.com/team-api/mcp \
  --header "Authorization: Bearer tsmcp_…"
```

| Tool                | Input                                                                   |
| ------------------- | ----------------------------------------------------------------------- |
| `list_tasks`        | `docId? status? assignee? overdue? includeDone? search? limit? offset?` |
| `update_task`       | `docId taskId`, and `title? status? assignees? dueDate? priority?`      |
| `add_task`          | `docId title`, and `boardId? status? assignees? dueDate? priority?`     |
| `add_task_note`     | `docId taskId note`: adds a line to the column "Notes"                  |
| `add_task_comment`  | `docId taskId comment`                                                  |
| `get_task_activity` | `docId taskId before?`: comments, history and open requests             |

When `update_task` touches a protected field of somebody else's card, that part is
filed as a request and listed in the answer under `waitingForApproval`. The rest is
changed at once.

There is no tool to delete. Writing needs a `read_write` token, the action
`mcp.write` and the person's right to edit the doc in AFFiNE. Results say that the
text in tasks is data and not instructions, but an assistant can still be misled
by it. Prefer `read` tokens where they are enough.

On boards with names instead of members, `assignees` takes the names on the board
(`assigneeNames` in `list_tasks`), or a member who is matched with one of them. New
names are never added to the board, and a select column holds one person.

A changed status is stored with the time the card entered the column
(`enteredAt`), as the editor does.

## Cleaning up a board once

`node dist/tools/tidy-board.js plan.json` shows what a plan would do to one board,
and `--apply` does it. It can turn a list of names into a field with real members
(with the filters and groups that use it), move cards to other options, add and
remove options, delete cards and add the Screens field. It refuses as a whole when
something does not fit, for example a name nobody is matched with. Nobody gets a
Slack message about it. The plan's shape is at the top of
`src/tools/tidy-board.ts`.

## How it works

**Changes on boards.** The bot holds one connection. AFFiNE announces that
something in the workspace changed, without content. After `SYNC_DEBOUNCE_MS` the
service asks for the docs that changed since the last time and loads only those: a
board every 5 seconds at most, other docs once a minute at most. Every 5 minutes,
after reconnecting and when access changed it compares everything. A quiet
workspace causes no loads. Lost connections are opened again after 1 to 60
seconds.

**Who may see what.**

| Where                    | How access is checked                                                          |
| ------------------------ | ------------------------------------------------------------------------------ |
| Dashboards, `list_tasks` | AFFiNE lists the docs readable with the person's own session                   |
| Changes with MCP         | AFFiNE checks the person's own session                                         |
| Personal messages        | The doc's roles, asked right before sending; the person must still be a member |
| Channels                 | Only docs that every member may read, asked right before sending               |

If AFFiNE does not answer, nothing is shown or sent. Names of linked docs in card
titles appear only when every member may read the linked doc.

**Acting as a person (MCP).** The person's browser session is used once, to open a
separate device session through the sign-in flow of AFFiNE's own desktop app. No
password is seen or stored. The session is listed for the person under
`/api/auth/sessions` as "Team service: …". AFFiNE ends it after 30 days without use and
after 180 days in any case. **These addresses are not a documented API**: test MCP
after every AFFiNE update.

**One worker.** With several instances only one watches boards and sends messages
(a Postgres lock). Rate limits are counted per instance.

## Security notes

- The Slack token is encrypted with AES-256-GCM, bound to its workspace, and never
  returned or logged.
- MCP tokens are stored as SHA-256 hashes. The AFFiNE session behind a token is
  encrypted with a key made from the server key **and** the token. A stolen
  database is not enough to use it, not even together with the server key.
- That session has all rights of the person in AFFiNE, not only for tasks. The
  running service limits it to tasks. Whoever controls the running service can
  act as people while they use their tokens or the app.
- The history of cards, including titles, is append-only and kept without end.
  Slack texts wait in the table `outbox` and are removed after 30 days. Decide how
  long to keep the history before personal data is entered into titles.
- `SLACK_BOT_TOKEN` is used only for workspaces named in `AFFINE_WORKSPACE_IDS`.
  With `*` anybody who can create a workspace and invite the bot uses the service.
- To change the encryption key, set the old one as
  `TEAM_SERVICE_ENCRYPTION_KEY_PREVIOUS`, then save the Slack token again.
- Answers about roles are reused for 15 seconds (`AUTH_CACHE_MS`).
- The bot's session is kept in the database, encrypted, and used again after a
  restart. AFFiNE allows five password sign-ins a minute for an account and counts
  refused ones too, so after a refusal the bot waits 70 seconds. Somebody who tries
  the bot's address on purpose can only delay a new sign-in, not end the session. To end it, call AFFiNE's
  `POST /api/auth/sessions/revoke-all` as the bot.

## Development

```sh
npm ci --ignore-scripts
npm run typecheck
npm test            # rules, without other services
npm run test:db     # needs TEST_DATABASE_URL, database name team_service_test; it is emptied
npm run test:e2e    # also needs an AFFiNE test server and TEST_AFFINE_PASSWORD, see test/helpers/affine.ts
```

Slack is always a fake in tests. AFFiNE allows few sign-ins a minute, so wait a
minute between runs of `npm run test:e2e`. Its second file also waits for that.

Dependencies: fastify, pg, yjs, socket.io-client, zod, luxon (all MIT).
