# SureForge Zendesk

An MCP server that lets an AI assistant, such as Codex, work with your Zendesk
Support tickets. It runs on your own machine and signs in with OAuth.

It is for support and engineering teams who already use an MCP client and want
it to search and read tickets, and, if you allow it, create tickets, update
them and add comments. You need [Node.js 20 or newer](#requirements).

**Status.** The latest release is `v0.6.0`. The `main` branch is work towards
0.7.0, which is **not released**, although the package files already carry that
number. This README describes `main`, and **some of it does not work in
v0.6.0**, including the read-only setting: see
[If you run v0.6.0](#if-you-run-v060). There is no npm package and no public
container image, so you install from source.

**Limits**

- One Zendesk account per running server.
- No tool deletes anything. The write tools cannot reassign a ticket, change
  its requester or set custom fields, and attachments are listed but not
  downloaded.
- Zendesk's own API-token and password sign-in are not supported.
- The automated tests use a mock Zendesk. Try the write tools in a Zendesk
  sandbox before you use them on a production account.

## Quickstart

### 1. Build it and see it work

You need no Zendesk account for this step:

```sh
git clone https://github.com/SureForgeTech/sureforge-zendesk.git
cd sureforge-zendesk/plugins/zendesk-connector
npm ci
npm run build
npm run e2e:mock
```

The last command starts the built server, calls its read tools against a mock
Zendesk on your machine, and should report no failures.

### 2. Connect your account

In Zendesk Admin Center, create a confidential OAuth client with the callback
URL `http://127.0.0.1:3219/callback` (details in
[Configure Zendesk OAuth](#configure-zendesk-oauth)). Then run:

```sh
npm run oauth:setup
```

It asks for the subdomain, the client id and the client secret, offers to save
them in a file only you can read, and opens the browser to authorize. Check
the result, without contacting Zendesk, with:

```sh
npm run doctor
```

### 3. Ask for something

Add the server to your MCP client. The three write tools are on unless you turn
them off. On `main`, this configuration turns them off to begin with; v0.6.0
needs [a different setting](#if-you-run-v060):

```json
{
  "mcpServers": {
    "zendesk": {
      "command": "node",
      "args": ["/absolute/path/to/sureforge-zendesk/plugins/zendesk-connector/dist/index.js"],
      "env": { "ZENDESK_READ_ONLY": "1" }
    }
  }
}
```

Restart the client and ask it to "check the Zendesk connection, then find
open high-priority tickets". The first answer names the Zendesk user you are
signed in as. Remove `ZENDESK_READ_ONLY` when you want the write tools, or
allow only some of them with `ZENDESK_ALLOWED_TOOLS`
([tool contracts](docs/tool-contracts.md)).

> **Warning:** `v0.6.0` ignores `ZENDESK_READ_ONLY` without saying so, and
> serves all three write tools. On that version, use the `ZENDESK_ALLOWED_TOOLS`
> value in the next section instead.

If something fails, see [Troubleshooting](#troubleshooting).

### If you run v0.6.0

The steps above build `main`. For the released version, follow
[its own README](https://github.com/SureForgeTech/sureforge-zendesk/blob/v0.6.0/README.md).
To leave only its seven read tools, set exactly this in the `env` block of your
MCP client configuration:

```json
"env": {
  "ZENDESK_ALLOWED_TOOLS": "zendesk_status,zendesk_search_tickets,zendesk_get_ticket,zendesk_list_brands,zendesk_list_groups,zendesk_list_users,zendesk_list_organizations"
}
```

Its Codex plugin does not list `ZENDESK_ALLOWED_TOOLS` among the settings it
passes on, so configure the server directly if you need that limit.

These parts of this page also differ in v0.6.0:

| On this page | In v0.6.0 |
| --- | --- |
| `npm run e2e:mock`, `npm run doctor`, `npm run healthcheck`, `npm run logout` | Do not exist. For the last two, run `node dist/index.js --healthcheck` or `--logout`. |
| `--doctor`, `--tools`, `--version`, `--help`, and refusing an unknown flag | Not recognized: the server starts instead. |
| `npm run oauth:setup` asks for missing values | It does not ask. Set the subdomain, client id and client secret first, in the environment or in `client.json`. |
| 31 tools | 10 tools: the seven above and the three write tools. It refuses to start if `ZENDESK_ALLOWED_TOOLS` names any other. |
| `--healthcheck` checks the tool settings | It does not, so it reports `ok` for an allowlist the server then refuses. |
| `ticket_views:read` in the default scope | Not requested. |
| `ZENDESK_REQUEST_TIMEOUT_MS` | Ignored: the connector sets no time limit of its own. |
| A retry setting holding only spaces uses the default | It counts as `0`. |
| The console needs five ids and two are optional | It needs all seven. |

## Service Operations console

The repository also includes a local back-office application for the service
desk workflows around the connector. It provides live queue health, native
Zendesk report links, intake architecture, knowledge-pipeline tracking, and
readiness controls while keeping existing intake configuration read-only. It is
a reference application: no account data is stored in this repository.

```sh
cd apps/operations-console
npm ci
npm run dev
```

Open `http://127.0.0.1:4177`. The server reads the existing owner-only Zendesk
OAuth client configuration from `~/.config/codex-zendesk/client.json`. OAuth
credentials and access tokens are never returned to the browser.

The account identifiers the console needs come from environment variables, so
the same build works against any account:

| Variable | Description |
| --- | --- |
| `ZENDESK_CONSOLE_BRAND_ID` | Brand the console is scoped to |
| `ZENDESK_CONSOLE_REQUEST_TYPE_FIELD_ID` | Ticket field that carries the request type |
| `ZENDESK_CONSOLE_SYSTEM_FIELD_ID` | Ticket field that carries the system |
| `ZENDESK_CONSOLE_VIEW_UNTRIAGED_ID` | View id for the untriaged queue |
| `ZENDESK_CONSOLE_VIEW_AGING_ID` | View id for the aging report |
| `ZENDESK_CONSOLE_VIEW_OPEN_ID` | View id for the open queue — optional, only builds a link |
| `ZENDESK_CONSOLE_VIEW_REQUEST_TYPE_ID` | View id for the request-type report — optional, only builds a link |

The first five are required: without one of them the console cannot read the
dashboard. The last two only build a link into the account, so the dashboard
is read without them and the status endpoint names them as missing.

See [`apps/operations-console/.env.example`](apps/operations-console/.env.example)
for a template. When a variable is missing, the console reports the missing
names instead of guessing an account.

For reverse-proxy, TLS, backup, recovery, upgrade, and rollback guidance, see
the [operations guide](docs/operations.md). For the supported deployment
shape, configuration precedence, and explicit non-goals, see the
[single-tenant deployment guide](docs/single-tenant-deployment.md).

## Tools

The full contract for every tool — inputs, result envelopes, errors, audit
events, the allowlist, and the versioning policy — is in the
[tool contracts](docs/tool-contracts.md) reference.

<!-- BEGIN GENERATED: tool table -->
The connector ships 31 tools: 28 read tools and 3 write tools.

| Tool | Access | Purpose |
| --- | --- | --- |
| `zendesk_status` | Read | Verify OAuth and identify the authenticated user |
| `zendesk_search_tickets` | Read | Search Zendesk with Zendesk search syntax |
| `zendesk_get_ticket` | Read | Read a ticket with users, organization, and comments |
| `zendesk_list_brands` | Read | List brands with page-based pagination |
| `zendesk_get_brand` | Read | Read one brand by id |
| `zendesk_list_groups` | Read | List groups with page-based pagination |
| `zendesk_get_group` | Read | Read one group by id |
| `zendesk_list_users` | Read | List users with page-based pagination |
| `zendesk_get_user` | Read | Read one user by id |
| `zendesk_list_organizations` | Read | List organizations with page-based pagination |
| `zendesk_get_organization` | Read | Read one organization by id |
| `zendesk_list_organization_users` | Read | List the users of an organization with page-based pagination |
| `zendesk_list_user_organizations` | Read | List the organizations of a user with page-based pagination |
| `zendesk_list_group_users` | Read | List the users of a group with page-based pagination |
| `zendesk_list_group_memberships` | Read | List the memberships of a group with page-based pagination |
| `zendesk_list_ticket_fields` | Read | List all ticket fields (one unpaginated response) |
| `zendesk_get_ticket_field` | Read | Read one ticket field by id |
| `zendesk_list_ticket_forms` | Read | List ticket forms with page-based pagination |
| `zendesk_get_ticket_form` | Read | Read one ticket form by id |
| `zendesk_list_views` | Read | List the shared and personal ticket views the authenticated user can see, with page-based pagination |
| `zendesk_list_view_tickets` | Read | List the tickets in one view, with page-based pagination |
| `zendesk_get_view` | Read | Read one view by id |
| `zendesk_list_triggers` | Read | List triggers (ticket business rules) with page-based pagination |
| `zendesk_get_trigger` | Read | Read one trigger by id |
| `zendesk_list_ticket_audits` | Read | List the audits of a ticket with page-based pagination |
| `zendesk_list_ticket_attachments` | Read | List the attachments of a ticket with page-based pagination |
| `zendesk_list_macros` | Read | List macros with page-based pagination |
| `zendesk_get_macro` | Read | Read one macro by id |
| `zendesk_create_ticket` | Write | Create a ticket |
| `zendesk_update_ticket` | Write | Update common ticket fields |
| `zendesk_add_ticket_comment` | Write | Add an internal note or public reply |
<!-- END GENERATED: tool table -->

The tool names, their access and their counts come from the connector's tool
policy; `scripts/generate-tool-tables.mjs` keeps this table in step with it.

Internal notes are the default for `zendesk_add_ticket_comment`. A new
ticket's first comment is public unless `public: false` is passed, because it
is the ticket's description. Write tools are marked explicitly in their MCP
annotations.

**Coming in 0.7.0, which is not released yet.** These behaviors differ from
0.6.0 on `main`; each needs a consumer-side adjustment:

- `zendesk_search_tickets` now labels every result with a `resultType`
  (`ticket`, `user`, `group` or `organization`), and only a ticket result
  carries an `agent_url`. A user, group or organization result no longer gets
  a ticket URL, so a consumer that reads `agent_url` on every result must
  check `resultType` first. The
  [tool contracts](docs/tool-contracts.md#agent_url) reference has the details.
- `zendesk_update_ticket` refuses an empty `tags` array. It used to send it,
  and Zendesk reads that as "remove every tag on the ticket", so a call that
  succeeded before now fails. Send the tags the ticket should keep.
- A tag must name something. Both write tools now reject a `tags` list that
  holds an empty string, so a call that sent `tags: [""]` fails instead of
  writing an empty tag.
- `zendesk_create_ticket` sends its first comment with `public: true`, so the
  requester sees the ticket's description. The value used to be left to the
  account's own default, and an account configured for private comments now
  gets a public one. The other way round as well: a call that passed
  `public: false` had the flag ignored and got the account's default, and now
  gets an internal first comment. Pass `public: false` to keep it internal.
- A `ZENDESK_MAX_RETRIES` or `ZENDESK_MAX_RETRY_DELAY_MS` that holds only
  spaces now means the default, 2 retries or 10000 milliseconds. It used to
  count as `0`. Set `0` explicitly to keep that
  (see [Configuration](#configuration)).

Version 0.6.1 was prepared but never tagged or published. The
[changelog](CHANGELOG.md) lists the other changes since 0.6.0.

The general procedure for moving an existing deployment to a target release —
reading that release's breaking changes, mapping them onto the tool clients
and the deployment's configuration, staging and validating the change — is in
the [migration guide](docs/migration-guide.md). No release migrates a
deployment automatically: the operator makes every change, and the
release-specific facts stay in the changelog and in this README.

## Requirements

- Node.js 20 or newer
- A Zendesk Support account
- A confidential Zendesk OAuth client

## Install from GitHub

Build the server as in the [Quickstart](#quickstart); the plugin and the MCP
client configuration below both run that build.

### Install as a Codex plugin

From the repository root:

```sh
codex plugin marketplace add "$PWD"
codex plugin add zendesk-connector@abd-enterprises
```

The marketplace id is still `abd-enterprises`, the name of an earlier owner, so
that existing installs keep working.

The plugin bundles a local STDIO MCP server. Restart the Codex client after
installation.

### Configure another MCP client

Use Node.js to start the built server from its absolute path:

```json
{
  "mcpServers": {
    "zendesk": {
      "command": "node",
      "args": ["/absolute/path/to/sureforge-zendesk/plugins/zendesk-connector/dist/index.js"]
    }
  }
}
```

Pass the OAuth environment variables described below through your MCP client's
environment configuration.

## Container image

No image is published for this repository, so build one from the repository
root:

```sh
docker build -t zendesk-mcp plugins/zendesk-connector
```

The image runs the STDIO MCP server, so keep stdin attached and pass the
settings listed in [Configuration](#configuration):

```sh
docker run --rm -i \
  -e ZENDESK_SUBDOMAIN=your-subdomain \
  -e ZENDESK_OAUTH_MODE=client_credentials \
  -e ZENDESK_OAUTH_CLIENT_ID=your-client-identifier \
  -e ZENDESK_OAUTH_CLIENT_SECRET=your-client-secret \
  zendesk-mcp
```

For authorization-code deployments, mount the owner-only OAuth client and
token files instead of placing secrets in the image:

```sh
docker run --rm -i \
  -e ZENDESK_SUBDOMAIN=your-subdomain \
  -e ZENDESK_OAUTH_CLIENT_FILE=/secrets/client.json \
  -e ZENDESK_OAUTH_TOKEN_FILE=/secrets/oauth.json \
  -v "$HOME/.config/codex-zendesk:/secrets" \
  zendesk-mcp
```

The container runs as the unprivileged `node` user, so the mounted client
file must be readable by it and the token file writable by it.

The image healthcheck runs `node dist/index.js --healthcheck`. Healthy means
the settings are present and well-formed, not that they are correct or that
Zendesk is reachable; use the `zendesk_status` tool for that.

## Configure Zendesk OAuth

Create a confidential OAuth client in Zendesk Admin Center under **Apps and
integrations > APIs > OAuth clients**. Register this callback URL:

```text
http://127.0.0.1:3219/callback
```

Set the client credentials locally:

```sh
export ZENDESK_SUBDOMAIN="your-subdomain"
export ZENDESK_OAUTH_CLIENT_ID="your-client-identifier"
export ZENDESK_OAUTH_CLIENT_SECRET="your-client-secret"
```

These exports are optional: `npm run oauth:setup` (below) asks for any value it
cannot find — the subdomain, the client id, and the client secret — in a
terminal, and offers to save the answers to
`~/.config/codex-zendesk/client.json` with owner-only permissions. Without a
terminal it prints what is missing and exits 1 instead of prompting.

For desktop clients that do not inherit shell environment variables, store the
same settings in `~/.config/codex-zendesk/client.json`:

```json
{
  "subdomain": "your-subdomain",
  "mode": "authorization_code",
  "clientId": "your-client-identifier",
  "clientSecret": "your-client-secret",
  "scope": "tickets:read tickets:write users:read organizations:read brands:read groups:read ticket_views:read"
}
```

Restrict the file to the current user with `chmod 600`. Environment variables
override values from this file.

Run the one-time browser authorization flow:

```sh
cd plugins/zendesk-connector
npm run oauth:setup
```

Access and rotating refresh tokens are stored at
`~/.config/codex-zendesk/oauth.json` with owner-only permissions. The server
refreshes expiring access tokens automatically and replaces rotated refresh
tokens atomically.

The default least-privilege scopes are:

```text
tickets:read tickets:write users:read organizations:read brands:read groups:read ticket_views:read
```

`ticket_views:read` covers the view tools (`zendesk_list_views`,
`zendesk_get_view` and `zendesk_list_view_tickets`). A token issued before that
scope was part of the
default does not carry it: re-run `npm run oauth:setup` so the larger grant
replaces the stored token, or — when the OAuth client has allowed scopes
configured in Admin Center — add the scope there too, because Zendesk refuses
the request with `400 invalid_scope` otherwise.

`brands:read` covers the brand tools (`zendesk_list_brands` and
`zendesk_get_brand`); it is part of the default scope, so no default-scope
expansion is needed for either of them.

`groups:read` covers the group tools (`zendesk_list_groups` and
`zendesk_get_group`); it is part of the default scope, so no default-scope
expansion is needed for either of them.

The module design names `triggers:read` for the trigger tools
(`zendesk_list_triggers` and `zendesk_get_trigger`) and `macros:read` for the
macro tools (`zendesk_list_macros` and `zendesk_get_macro`) as candidate
scopes pending sandbox verification. Neither candidate is included in the
default scope. [Resource module design](docs/resource-module-design.md)

Whether Zendesk offers a per-resource macros scope is unverified. Use the
broad `read` scope as the fallback if Zendesk rejects `macros:read`.
Grant the scope you need on the Zendesk OAuth client and include it in
`ZENDESK_OAUTH_SCOPE`. If Zendesk denies a request for insufficient scope,
the connector surfaces the HTTP 403 as an error.

Override them with `ZENDESK_OAUTH_SCOPE` when your workflow needs a different
set.

### Unattended service workflow

For a confidential server-to-server client, set:

```sh
export ZENDESK_OAUTH_MODE="client_credentials"
```

The server obtains access tokens in memory and requests a new token after
expiration or an authorization failure. Zendesk does not issue refresh tokens
for this flow.

### Manually managed OAuth access token

For testing, you can provide an existing OAuth access token:

```sh
export ZENDESK_OAUTH_MODE="access_token"
export ZENDESK_OAUTH_ACCESS_TOKEN="your-oauth-access-token"
```

This remains OAuth authentication, but the server cannot renew the token.

### Doctor preflight

The doctor runs the same configuration and tool-policy validation as startup
and adds the checks that only matter before the first request, without
contacting Zendesk:

- The OAuth configuration, including the owner-only permission requirement on
  the client file.
- The tool policy (`ZENDESK_READ_ONLY` and `ZENDESK_ALLOWED_TOOLS`).
- The setup callback port (`ZENDESK_OAUTH_CALLBACK_PORT`, default 3219): it
  must be decimal digits naming an integer from 1 to 65535 and free to bind
  on `127.0.0.1`. This check runs only in `authorization_code` mode and only
  when re-running setup is the remedy for the token problem — the file is
  missing, unparseable, or lacks a token field (a path or permission problem
  skips it), and setup needs the port.
- The stored token file in `authorization_code` mode: its path must not be
  the OAuth client file (setup's atomic write would replace the client
  credentials with the token), it must exist (a missing
  file is reported as "run `npm run oauth:setup`"), be a regular file, parse
  as JSON, and contain both an `access_token` and a `refresh_token` (renewal
  fails without one once the access token expires). It must also be readable
  only by its owner. The permission check is doctor-only; the server itself
  reads the token file without inspecting its permissions, and on Windows the
  doctor skips the check too, where Node reports synthetic permission bits
  regardless of the file's ACLs.

Run it with `npm run doctor` from `plugins/zendesk-connector` (the repository
root has no `package.json`), or directly with the built output:

```sh
node plugins/zendesk-connector/dist/index.js --doctor
```

With `--tools` the doctor also prints what the agent will receive: the
resolved base URL, the OAuth mode, the requested scope, and the enabled tool
names. When a token is stored, it also prints the scope the account granted
and the token's expiry, so the scope the connector asks for and the scope it
was given can be compared. Nothing it prints contacts Zendesk.

```sh
npm run doctor -- --tools
```

The `npm run` form rebuilds first, so it needs the dev dependencies that
`npm ci` installs. The direct form runs the build you already have.

A clean run of the doctor prints one all-clear line on stdout and exits 0 —
`npm run --silent doctor` suppresses npm's own script banners, so exactly one
line reaches the shell. Each failing check is one actionable line on stderr
and the exit code is 1, so a script can gate on it. The configuration messages
and the token file's missing, unparseable, and incomplete messages are the
server's own error strings; the port and the token file-state messages (an
unreadable path, not a regular file, loose permissions) are the doctor's, and
nothing printed carries credential values.

An explicit command-line flag always wins over the environment-variable
shortcuts: `--doctor` (or `--logout`) runs its own mode even on a host that
exports `ZENDESK_HEALTHCHECK=1`. When two mode flags appear together, the
order is `--healthcheck`, then `--doctor`, then `--logout`.

`--version` prints the version of the installed connector and exits 0. It
comes from the package manifest, so it needs no account, no configuration file
and no network, and it wins over the `ZENDESK_HEALTHCHECK` shortcut.

```sh
node plugins/zendesk-connector/dist/index.js --version
```

`--help` prints the usage of the command line, and a flag the connector does
not know is refused with exit code 2 rather than starting the server — an
unknown flag used to fall through to the server, which then waited on stdin
forever and printed nothing, so a typo read as a broken install.

```sh
node plugins/zendesk-connector/dist/index.js --help
```

### Healthcheck and shutdown

The server validates its OAuth configuration and tool policy and exits
without serving when it is started with `--healthcheck`, or with
`ZENDESK_HEALTHCHECK=1` (or `true`):

```sh
node plugins/zendesk-connector/dist/index.js --healthcheck
```

The same check runs as `npm run healthcheck` from `plugins/zendesk-connector`,
and the logout that revokes the token and removes the stored credentials runs
as `npm run logout` there. Both run the built output, so run `npm run build`
first.

A valid configuration prints `{"healthcheck":"ok"}` on stdout and exits 0. A
missing or invalid one prints `{"healthcheck":"fail","error":"..."}` on stderr
and exits 1. The check never contacts Zendesk and never prints credential
material; the failure reason can name the client-file path it could not read.

`SIGINT` and `SIGTERM` close the server and exit 0, or 1 if closing fails. A
second signal exits immediately with 130 or 143, and a shutdown that hangs is
force-exited with code 1 after `ZENDESK_SHUTDOWN_TIMEOUT_MS` milliseconds. The
server writes `server_start` and `server_shutdown` events to stderr.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `ZENDESK_SUBDOMAIN` | | Zendesk subdomain |
| `ZENDESK_BASE_URL` | | Full HTTPS Zendesk URL; overrides subdomain |
| `ZENDESK_OAUTH_MODE` | `authorization_code` | `authorization_code`, `client_credentials`, or `access_token` |
| `ZENDESK_OAUTH_CLIENT_ID` | | OAuth client identifier |
| `ZENDESK_OAUTH_CLIENT_SECRET` | | Confidential OAuth client secret |
| `ZENDESK_OAUTH_ACCESS_TOKEN` | | Existing OAuth token for `access_token` mode |
| `ZENDESK_OAUTH_CLIENT_FILE` | `~/.config/codex-zendesk/client.json` | Owner-only confidential client configuration |
| `ZENDESK_OAUTH_TOKEN_FILE` | `~/.config/codex-zendesk/oauth.json` | Authorization-code token store |
| `ZENDESK_OAUTH_SCOPE` | Least-privilege ticket scopes | Space-separated Zendesk scopes |
| `ZENDESK_OAUTH_CALLBACK_PORT` | `3219` | Local setup callback port |
| `ZENDESK_MAX_RETRIES` | `2` | Automatic `429` retries, from 0 to 5 |
| `ZENDESK_MAX_RETRY_DELAY_MS` | `10000` | Maximum automatic rate-limit wait, from 0 to 60000 |
| `ZENDESK_REQUEST_TIMEOUT_MS` | `30000` | Longest one request to Zendesk may take, from 1000 to 300000 ([timeouts](docs/tool-contracts.md#error-contract)) |
| `ZENDESK_HEALTHCHECK` | | Set to `1` or `true` to validate the configuration and exit instead of serving |
| `ZENDESK_ALLOWED_TOOLS` | All compiled tools | Comma-separated subset of tool names to serve |
| `ZENDESK_READ_ONLY` | | Set to `1` or `true` to serve only the read tools; a `ZENDESK_ALLOWED_TOOLS` value naming a write tool is then rejected at startup. When it is unset, the write tools stay on. It has no effect in v0.6.0 |
| `ZENDESK_SHUTDOWN_TIMEOUT_MS` | `5000` | Milliseconds before a hung shutdown is force-exited |

Secret storage and secret-manager patterns: [Secrets and storage](docs/secrets-and-storage.md).

**Compatibility note:** the two retry settings now follow the same environment
rules as the other variables: the value is trimmed, and an empty or
whitespace-only value counts as unset and uses the default in the table above.
A whitespace-only `ZENDESK_MAX_RETRIES` therefore allows the default two
automatic `429` retries, and a whitespace-only `ZENDESK_MAX_RETRY_DELAY_MS`
allows the default 10000-millisecond (10-second) maximum automatic rate-limit
wait. A whitespace-only value used to be parsed as the number zero, which
turned the automatic retries off and capped the rate-limit wait at no wait at
all. Set the variable explicitly to `0` to keep that behavior:
`ZENDESK_MAX_RETRIES=0` leaves the automatic retries off, and
`ZENDESK_MAX_RETRY_DELAY_MS=0` accepts no wait at all, so only a rate-limited
response that asks for no delay is retried.

## Troubleshooting

`client.json` is `~/.config/codex-zendesk/client.json`, or the file
`ZENDESK_OAUTH_CLIENT_FILE` names. Restart the server after a change.

| Symptom | Fix |
| --- | --- |
| `Zendesk connector is not configured. Set ZENDESK_SUBDOMAIN or ZENDESK_BASE_URL.` | Set one of the two, or add `"subdomain"` to `client.json`. |
| `Zendesk OAuth is not configured. Set OAuth client credentials and run npm run oauth:setup...` | Set `ZENDESK_OAUTH_CLIENT_ID` and `ZENDESK_OAUTH_CLIENT_SECRET`, or add `"clientId"` and `"clientSecret"` to `client.json`. |
| `ZENDESK_OAUTH_CLIENT_ID and ZENDESK_OAUTH_CLIENT_SECRET are required for this OAuth mode.` | The mode is set but a credential is missing. Set both, as in the row above. |
| A desktop MCP client reports "not configured" although your shell works | Desktop applications do not see shell exports. Put the settings in `client.json`. |
| `No refresh token found in ...`, `OAuth token file ... does not contain an access_token.` or `Unable to read OAuth token file ...` | Run `npm run oauth:setup` again. If the doctor says the file exists but cannot be opened, fix its owner or permissions instead. |
| `OAuth token file ... is not a regular file.` | Usually a directory sits at that path. Remove it, or fix `ZENDESK_OAUTH_TOKEN_FILE`. |
| `OAuth token file ... is the OAuth client file. ...` | Point `ZENDESK_OAUTH_TOKEN_FILE`, or `"tokenFile"` in `client.json`, at another path. Setup would otherwise overwrite your client credentials. |
| `... must be readable only by its owner (chmod 600).` | Run `chmod 600` on the file the message names. The connector and the console refuse a shared client file; only the doctor checks the token file. Windows skips this check. |
| `... has a "tokenFile" value that must be a non-empty path string.` | Use an absolute path, because `~` is not expanded, or remove the field to use the default. |
| `... has a "baseUrl" value that must be a string.` (or `"subdomain"`) | Fix or remove the field in `client.json`. An environment variable does not override a value of the wrong type. |
| `ZENDESK_READ_ONLY must be 1, true, 0, or false.` | Use one of those values, or unset it. |
| `ZENDESK_READ_ONLY conflicts with write tools in ZENDESK_ALLOWED_TOOLS: ...` | Remove the named tools from `ZENDESK_ALLOWED_TOOLS`, or unset `ZENDESK_READ_ONLY`. |
| `ZENDESK_OAUTH_CALLBACK_PORT must be an integer from 1 to 65535, ...` | Use decimal digits, for example `3219`, or unset it. |
| `... cannot listen on port 3219: another process holds the port ...` | Often an earlier setup is still waiting. Stop it, or set `ZENDESK_OAUTH_CALLBACK_PORT` to a free port and register the new callback URL in Zendesk. |
| `... this user cannot bind the port ...` | The system refused the port. Use one above 1023, and check for a sandbox or firewall. |
| The browser opens but Zendesk reports an authorization error | The callback URL registered in Zendesk must match `http://127.0.0.1:3219/callback` exactly, with your port if you changed it. Then run setup again. |
| Tool calls fail with `Zendesk API request failed: HTTP 403 ...` | The token lacks a scope, or the Zendesk role lacks the permission. See [Fixing a missing scope](#fixing-a-missing-scope). |
| You want to check the setup | Run `npm run doctor`. It does not contact Zendesk; the `zendesk_status` tool does. |

### Fixing a missing scope

1. Add the scope to `ZENDESK_OAUTH_SCOPE`, which replaces the whole default
   list. If the OAuth client in Admin Center has allowed scopes, add it there
   too; otherwise Zendesk answers `400 invalid_scope`.
2. Get a new token. In `authorization_code` mode run `npm run oauth:setup`
   again. In `client_credentials` mode the next token request asks for it. In
   `access_token` mode supply a new token.
3. Restart the server.

## Development

```sh
cd plugins/zendesk-connector
npm ci
npm run check
npm pack --dry-run
```

The tests use mock HTTP responses and in-memory MCP transports. They do not
require a Zendesk account. `npm run check` also runs the DCO sign-off check's
self-test, which needs the GitHub CLI (`gh`) on the path; it uses no account
and no network beyond loopback.

## Security

Do not commit OAuth client secrets, access tokens, refresh tokens, or token
files. Report a vulnerability privately, as [SECURITY.md](SECURITY.md)
describes; it also holds the credential-handling policy.

## Project status

This project is under active development. Review tool permissions and test in a
Zendesk sandbox before enabling write tools against a production account.

## License

Apache-2.0. See [LICENSE](LICENSE).

Zendesk is a trademark of Zendesk, Inc. This project is independently maintained
by SureForgeTech and is not affiliated with or endorsed by Zendesk, Inc.
