import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ZendeskConfig } from "./auth.js";
import { ZendeskClient } from "./client.js";
import { runLogout } from "./logout.js";
import { createZendeskServer } from "./server.js";

// Two real loopback servers: the account, which answers with a redirect, and
// another host, which records whatever reaches it.

async function listen(ctx: TestContext, answer: RequestListener) {
  const requests: string[] = [];
  const authorizations: Array<string | undefined> = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    authorizations.push(request.headers.authorization);
    request.resume();
    answer(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  ctx.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, authorizations };
}

async function redirectingAccount(ctx: TestContext, status: number) {
  const other = await listen(ctx, (_request, response) => {
    response.end('{"access_token":"dummy-other-token"}');
  });
  const account = await listen(ctx, (request, response) => {
    response.writeHead(status, { location: `${other.url}${request.url}` });
    response.end();
  });
  return { other, account };
}

function configFor(baseUrl: string, overrides: Partial<ZendeskConfig>): ZendeskConfig {
  return {
    baseUrl,
    mode: "access_token",
    accessToken: "dummy-access-token",
    clientId: "dummy-client-id",
    clientSecret: "dummy-client-secret",
    tokenFile: "/unused",
    scope: "tickets:read",
    ...overrides,
  };
}

/** The text a tool returns to the agent. */
async function toolError(
  ctx: TestContext,
  config: ZendeskConfig,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const server = createZendeskServer(new ZendeskClient(config));
  const caller = new Client({ name: "redirect-test", version: "1.0.0" });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), caller.connect(near)]);
  ctx.after(() => caller.close());
  const result = await caller.callTool({ name, arguments: args });
  assert.equal(result.isError, true);
  const [{ text }] = result.content as Array<{ text: string }>;
  return (JSON.parse(text) as { error: string }).error;
}

const ADDRESS_ADVICE =
  "Check the Zendesk address in ZENDESK_BASE_URL or ZENDESK_SUBDOMAIN, or in the client file.";

for (const mode of ["client_credentials", "authorization_code"] as const) {
  test(`a sign-in in ${mode} mode does not follow a redirect`, async (ctx) => {
    const directory = await mkdtemp(join(tmpdir(), "zendesk-redirect-"));
    ctx.after(() => rm(directory, { recursive: true, force: true }));
    const tokenFile = join(directory, "oauth.json");
    const stored = JSON.stringify({
      access_token: "dummy-expired-token",
      refresh_token: "dummy-refresh-token",
      expires_at: "2000-01-01T00:00:00.000Z",
    });
    await writeFile(tokenFile, stored, { mode: 0o600 });

    for (const status of [301, 302, 303, 307, 308]) {
      const { other, account } = await redirectingAccount(ctx, status);
      const error = await toolError(
        ctx,
        configFor(account.url, { mode, tokenFile }),
        "zendesk_get_ticket",
        { ticketId: 1 },
      );
      // The whole sentence reaches the agent: the redaction leaves it alone.
      assert.equal(
        error,
        `Zendesk OAuth sign-in was answered with a redirect (HTTP ${status}), which the connector does not follow. ${ADDRESS_ADVICE}`,
      );
      assert.deepEqual(account.requests, ["POST /oauth/tokens"]);
      assert.deepEqual(other.requests, []);
    }
    assert.equal(await readFile(tokenFile, "utf8"), stored);
  });
}

test("a write does not follow a redirect and names the address to check", async (ctx) => {
  const { other, account } = await redirectingAccount(ctx, 307);
  const error = await toolError(ctx, configFor(account.url, {}), "zendesk_add_ticket_comment", {
    ticketId: 1,
    body: "Example",
  });
  assert.equal(
    error,
    `Zendesk API request failed: HTTP 307 Temporary Redirect. The connector does not follow a redirect. ${ADDRESS_ADVICE} ` +
      "The change may still have been made, and the connector did not send it again. Check in Zendesk before you repeat it.",
  );
  assert.equal(account.requests.length, 1);
  assert.deepEqual(other.requests, []);
});

test("--logout does not follow a redirect when it revokes the token", async (ctx) => {
  // The logout removes the token file, so its path is this test's own.
  const directory = await mkdtemp(join(tmpdir(), "zendesk-redirect-"));
  ctx.after(() => rm(directory, { recursive: true, force: true }));
  const { other, account } = await redirectingAccount(ctx, 307);
  const lines: string[] = [];
  const code = await runLogout({
    config: configFor(account.url, { tokenFile: join(directory, "absent-oauth.json") }),
    sink: (line) => void lines.push(line),
    writeOut: (line) => void lines.push(line),
    writeError: (line) => void lines.push(line),
  });
  assert.equal(code, 1);
  assert.match(lines.join(""), /HTTP 307 .*Check the Zendesk address/);
  assert.doesNotMatch(lines.join(""), /dummy-/);
  assert.deepEqual(account.requests, ["DELETE /api/v2/oauth/tokens/current"]);
  assert.deepEqual(other.requests, []);
});

test("a read that is redirected to another host does not take the token along", async (ctx) => {
  const { other, account } = await redirectingAccount(ctx, 307);
  await new ZendeskClient(configFor(account.url, {})).request("/tickets/1.json");
  assert.deepEqual(account.authorizations, ["Bearer dummy-access-token"]);
  assert.deepEqual(other.authorizations, [undefined]);
});
