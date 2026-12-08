# Zendesk MCP Product Roadmap

## Current position

The repository is an OAuth-only local MCP server for Zendesk Support. It
currently ships **31 tools — 28 read and 3 write**: status validation, ticket
search, ticket reads, ticket creation, ticket updates, ticket comments, and
read-only reads of brands, groups, users, organizations, ticket fields,
ticket forms, views, view tickets, triggers, ticket audits, attachments and
macros, plus the group, organization and user relationships. A local
service-operations console sits alongside it. The tool table in the root
`README.md` is generated from the tool policy, so it is the current list.

It is not yet an organization-ready shared service. Authorization policy,
auditability, deployment, and release engineering have shipped; the largest
gaps are multi-user OAuth isolation (a design in
`docs/multi-user-oauth-isolation.md`), the resource modules that are designed
but not yet built (automations, SLA policies, and Guide content), a live run
of the read-only end-to-end harness against a disposable Zendesk sandbox,
signed release artifacts, and the independent security review that v1.0
requires.

Customer-specific brands, groups, dashboard IDs, ticket counts, URLs, and
operational handoff notes belong in a customer deployment or private operations
repository, not in the public connector package.

## Product direction

The primary product is a secure Zendesk MCP server. The operations console is
an optional reference application and should not be required to run the MCP
server.

The product remains OAuth-only. API-token and password authentication are out
of scope.

## Roadmap

Status below was read from the tree on 2026-12-08:
`plugins/zendesk-connector/src/policy.ts` for the tool surface, `CHANGELOG.md`
for what is prepared, and `docs/release-records.md` for what is released.
`CHANGELOG.md` carries prepared sections for `0.4.0`
through `0.7.0`; `docs/release-records.md` and the only tag, `v0.6.0`, record
one released version.

### v0.4: Public-project baseline

- Remove customer-specific configuration from general product documentation.
- Resolve package, repository, author, and runtime user-agent branding.
- Add CI for typecheck, tests, package validation, and dependency checks.
- Add a Docker build to CI and audit production dependencies.
- Add a changelog and release process.
- Add issue intake templates and a release checklist.
- Add configuration validation and clearer startup diagnostics.
- Document local Codex installation and supported OAuth scopes.
- Add generic examples for local use and server deployment.

### v0.5: Security and governance

- Add a policy layer for read versus write tools.
- Add deployment-configurable tool allowlists.
- Add structured audit events for every write operation.
- Attribute audit events to the authenticated Zendesk user after connection
  status is established.
- Redact credentials, tokens, and sensitive ticket content from logs and errors.
- Improve OAuth refresh-token rotation, revocation, logout, and concurrent
  refresh handling.
- Add tests for scope failures, 401/429 responses, pagination, and secret
  redaction.

### v0.6: Organizational deployment

- Provide a supported Docker image.
- Document secret-manager integration and encrypted persistent token storage.
- Add reverse-proxy/TLS, backup, recovery, upgrade, and rollback guidance.
- The supported single-tenant deployment model is defined in
  `docs/single-tenant-deployment.md`; any multi-tenant hosting work comes
  only after that model.

### v0.7: Zendesk resource coverage

Status: **partial** — what shipped is in the tree, what is left is designed in
[resource-module-design.md](resource-module-design.md) and not built.

- Extend brands, groups, users, and organizations beyond their existing
  read-only lists. **Shipped** — each family has a single-record read, and the
  organization/user relationship reads are in the tool set.
- Add views, triggers, macros, automations, and SLA resources. **Partial** —
  views, triggers and macros shipped; automations and SLA policies are
  designed, not built.
- Add Guide categories, sections, and articles. **Designed, not built.**
- Investigate and add supported Explore dashboard/report operations when a
  documented and sandbox-verified API surface exists; until then, follow this
  product's browser-only boundary ([explore-boundary.md](explore-boundary.md)).
- Keep each module's OAuth scopes and read/write behavior explicit.

### v1.0: Supported product

- Stabilize MCP tool contracts and versioning.
- Publish security, privacy, data-retention, and incident-response policies.
- Add signed release artifacts.
- Complete end-to-end tests against a disposable Zendesk sandbox.
- Publish migration and breaking-change documentation.
- Complete an independent security review before recommending production use.

## Buildable today

The following work can be completed in the current repository without needing
new Zendesk credentials or customer-side configuration.

The four items this section used to list are **done**: the module designs
exist ([resource-module-design.md](resource-module-design.md)), the brands,
groups, users and organizations tools have single-record reads and
relationship reads, the browser-only boundary is recorded
([explore-boundary.md](explore-boundary.md)), and the migration process is
documented ([migration-guide.md](migration-guide.md)).

What is left that still needs no credentials:

1. Build the modules that are designed but not implemented — automations, SLA
   policies, and Guide categories, sections and articles — from
   [resource-module-design.md](resource-module-design.md), confirming every
   candidate OAuth scope before any code references it and regenerating the
   tool tables with `node scripts/generate-tool-tables.mjs --write`.
2. Extend the hermetic end-to-end harness to the three write tools. It
   currently exercises the read tools only, so a write-path regression is
   caught by the unit tests alone.

A live run of that harness against a disposable Zendesk sandbox is **not** in
this list: the harness needs no credentials, the account does. It is recorded
as a gap under [Current position](#current-position).

## Explicit non-goals

- API-token or password authentication.
- Committing OAuth credentials, access tokens, refresh tokens, or customer data.
- Treating MCP annotations as an authorization system.
- Embedding one Zendesk customer's brands, dashboards, groups, or workflows in
  the public core package.
