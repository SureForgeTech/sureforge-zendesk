import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ZendeskAuthError, type ZendeskConfig } from "./auth.js";
import { ZendeskClient, ZendeskError } from "./client.js";
import { createZendeskServer } from "./server.js";
import { requestTimeoutMs } from "./timeLimit.js";

// These tests use a real loopback server, because the time limit has to stop
// a real request. Each server records what it received, so a request that was
// sent twice is a failure.

const LIMIT_MS = 150;

/** Starts a loopback Zendesk and returns its URL and the requests it got. */
async function startZendesk(ctx: TestContext, answer: RequestListener) {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    request.resume();
    answer(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  ctx.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, requests };
}

function clientFor(baseUrl: string, overrides: Partial<ZendeskConfig> = {}) {
  return new ZendeskClient(
    {
      baseUrl,
      mode: "access_token",
      accessToken: "invented-access-token",
      tokenFile: "/unused",
      scope: "tickets:read",
      ...overrides,
    },
    globalThis.fetch,
    async () => undefined,
    2,
    10_000,
    LIMIT_MS,
  );
}

test("a read that gets no answer fails in time and is sent once", { timeout: 10_000 }, async (ctx) => {
  const zendesk = await startZendesk(ctx, () => {});
  await assert.rejects(
    clientFor(zendesk.baseUrl).request("/tickets.json"),
    (error: unknown) => {
      assert.ok(error instanceof ZendeskError);
      assert.match(error.message, /timed out: no complete response within 150 ms/);
      assert.match(error.message, /Nothing was changed/);
      return true;
    },
  );
  assert.deepEqual(zendesk.requests, ["GET /api/v2/tickets.json"]);
});

test("a body that stalls after its headers fails in time", { timeout: 10_000 }, async (ctx) => {
  const zendesk = await startZendesk(ctx, (_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.write('{"tickets":[');
  });
  await assert.rejects(
    clientFor(zendesk.baseUrl).request("/tickets.json"),
    /timed out: no complete response/,
  );
  assert.equal(zendesk.requests.length, 1);
});

test("a write that times out is not sent again and says it may have happened", { timeout: 20_000 }, async (ctx) => {
  const zendesk = await startZendesk(ctx, () => {});
  const server = createZendeskServer(clientFor(zendesk.baseUrl));
  const caller = new Client({ name: "time-limit-test", version: "1.0.0" });
  const [near, far] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(far), caller.connect(near)]);
  ctx.after(() => caller.close());

  const writes = [
    ["zendesk_create_ticket", { subject: "Example", comment: "Example" }],
    ["zendesk_update_ticket", { ticketId: 1, status: "open" }],
    ["zendesk_add_ticket_comment", { ticketId: 1, body: "Example" }],
  ] as const;
  for (const [name, args] of writes) {
    zendesk.requests.length = 0;
    const result = await caller.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
    const [{ text }] = result.content as Array<{ text: string }>;
    // The whole sentence reaches the agent: the redaction leaves it alone.
    assert.deepEqual(JSON.parse(text), {
      error:
        "Zendesk API request timed out: no complete response within 150 ms. " +
        "The change may still have been made, and the connector did not send " +
        "it again. Check in Zendesk before you repeat it.",
    });
    assert.equal(zendesk.requests.length, 1, `${name} was sent once`);
  }
});

test("each attempt gets its own limit, and the wait between them has none", { timeout: 10_000 }, async (ctx) => {
  let calls = 0;
  const zendesk = await startZendesk(ctx, (_request, response) => {
    calls += 1;
    const status = calls < 3 ? 429 : 200;
    setTimeout(() => {
      response.writeHead(status, { "retry-after": "0" });
      response.end('{"ticket":{"id":1}}');
    }, 70);
  });
  const client = new ZendeskClient(
    clientFor(zendesk.baseUrl).config,
    globalThis.fetch,
    () => new Promise((resolve) => setTimeout(resolve, LIMIT_MS * 2)),
    2,
    10_000,
    LIMIT_MS,
  );
  // A refused write is safe to send again, so the 429 retries still work.
  assert.deepEqual(
    await client.request("/tickets.json", { method: "POST", body: {} }),
    { ticket: { id: 1 } },
  );
  assert.equal(calls, 3);
});

test("a sign-in that gets no answer fails in time and sends no API request", { timeout: 10_000 }, async (ctx) => {
  const zendesk = await startZendesk(ctx, () => {});
  const client = clientFor(zendesk.baseUrl, {
    mode: "client_credentials",
    clientId: "invented-client-id",
    clientSecret: "invented-client-secret",
  });
  await assert.rejects(
    client.request("/tickets.json", { method: "POST", body: {} }),
    (error: unknown) => {
      assert.ok(error instanceof ZendeskAuthError);
      assert.match(error.message, /sign-in timed out: no complete response within 150 ms/);
      return true;
    },
  );
  assert.deepEqual(zendesk.requests, ["POST /oauth/tokens"]);
});

test("a refresh that times out keeps the stored token and names the way back", { timeout: 10_000 }, async (ctx) => {
  const directory = await mkdtemp(join(tmpdir(), "zendesk-time-limit-"));
  ctx.after(() => rm(directory, { recursive: true, force: true }));
  const tokenFile = join(directory, "oauth.json");
  const stored = JSON.stringify({
    access_token: "invented-expired-token",
    refresh_token: "invented-refresh-token",
    expires_at: "2000-01-01T00:00:00.000Z",
  });
  await writeFile(tokenFile, stored, { mode: 0o600 });

  const zendesk = await startZendesk(ctx, () => {});
  const client = clientFor(zendesk.baseUrl, {
    mode: "authorization_code",
    clientId: "invented-client-id",
    clientSecret: "invented-client-secret",
    tokenFile,
  });
  await assert.rejects(client.request("/tickets.json"), /run npm run oauth:setup/);
  assert.deepEqual(zendesk.requests, ["POST /oauth/tokens"]);
  assert.equal(await readFile(tokenFile, "utf8"), stored);
});

test("a write whose connection drops says it may have happened", { timeout: 10_000 }, async (ctx) => {
  const zendesk = await startZendesk(ctx, (request) => {
    request.socket.destroy();
  });
  await assert.rejects(
    clientFor(zendesk.baseUrl).request("/tickets.json", {
      method: "POST",
      body: { ticket: {} },
    }),
    (error: unknown) => {
      assert.ok(error instanceof ZendeskError);
      assert.match(error.message, /fetch failed\. The change may still have been made/);
      return true;
    },
  );
  assert.deepEqual(zendesk.requests, ["POST /api/v2/tickets.json"]);
});

test("an access token that a request cannot carry is not shown in a tool result", async (ctx) => {
  const directory = await mkdtemp(join(tmpdir(), "zendesk-bad-token-"));
  ctx.after(() => rm(directory, { recursive: true, force: true }));
  const token = "dummy-one\ndummy-two";
  const tokenFile = join(directory, "oauth.json");
  await writeFile(tokenFile, JSON.stringify({ access_token: token }), { mode: 0o600 });
  const zendesk = await startZendesk(ctx, (_request, response) => {
    response.end(JSON.stringify({ access_token: token }));
  });
  const client = { clientId: "dummy-id", clientSecret: "dummy-secret" };
  const cases: Array<[Partial<ZendeskConfig>, RegExp]> = [
    [{ accessToken: token }, /ZENDESK_OAUTH_ACCESS_TOKEN holds an access token with a line break/],
    [{ ...client, mode: "authorization_code", tokenFile }, /The stored OAuth token file holds an access token with/],
    [{ ...client, mode: "client_credentials" }, /The Zendesk OAuth response holds an access token with/],
  ];
  for (const [overrides, reason] of cases) {
    const server = createZendeskServer(clientFor(zendesk.baseUrl, overrides));
    const caller = new Client({ name: "bad-token-test", version: "1.0.0" });
    const [near, far] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(far), caller.connect(near)]);
    ctx.after(() => caller.close());
    for (const [name, args] of [
      ["zendesk_get_ticket", { ticketId: 1 }],
      ["zendesk_add_ticket_comment", { ticketId: 1, body: "Example" }],
    ] as const) {
      const result = await caller.callTool({ name, arguments: args });
      const text = JSON.stringify(result.content);
      assert.equal(result.isError, true, name);
      assert.match(text, reason);
      assert.doesNotMatch(text, /dummy-one|dummy-two/);
    }
  }
  assert.ok(zendesk.requests.every((request) => request === "POST /oauth/tokens"));
  // White space at the end was always dropped, and still is.
  await clientFor(zendesk.baseUrl, { accessToken: "dummy-token\n" }).request("/tickets.json");
});

test("a write says nothing was sent only when no connection was made", { timeout: 10_000 }, async (ctx) => {
  const write = { method: "POST", body: { ticket: {} } } as const;
  // A real refused connection: the port was free a moment ago.
  const closed = createServer();
  await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const { port } = closed.address() as AddressInfo;
  await new Promise((resolve) => closed.close(resolve));
  const closedUrl = `http://127.0.0.1:${port}`;
  await assert.rejects(clientFor(closedUrl).request("/tickets.json", write), {
    name: "ZendeskError",
    message:
      "Zendesk API request failed: no connection could be made (ECONNREFUSED). " +
      "The request was not sent, so nothing was changed. " +
      "Check the network and the Zendesk address, then try again.",
  });

  const failWith = (code?: string) =>
    new ZendeskClient(clientFor(closedUrl).config, async () => {
      const cause = code ? Object.assign(new Error("invented"), { code }) : undefined;
      throw new TypeError("fetch failed", { cause });
    }).request("/tickets.json", write);
  for (const code of ["ENOTFOUND", "EAI_AGAIN"]) {
    await assert.rejects(failWith(code), /The request was not sent/, code);
  }
  for (const code of ["ECONNRESET", "ETIMEDOUT", "EPIPE", "UND_ERR_SOCKET", undefined]) {
    await assert.rejects(failWith(code), /The change may still have been made/, code);
  }

  // The write arrived, and its answer points at an address that refuses. The
  // body never comes, and the status is reported all the same.
  let released: Promise<unknown> | undefined;
  const zendesk = await startZendesk(ctx, (_request, response) => {
    released = once(response, "close");
    response.writeHead(303, { location: `${closedUrl}/elsewhere` });
    response.flushHeaders();
  });
  await assert.rejects(
    clientFor(zendesk.baseUrl).request("/tickets.json", write),
    /HTTP 303 See Other\. .*Check the Zendesk address in ZENDESK_BASE_URL .*The change may still have been made/,
  );
  assert.ok(released);
  await released;
  assert.deepEqual(zendesk.requests, ["POST /api/v2/tickets.json"]);
});

test("a read that fails without a timeout keeps its own error", async () => {
  const refused = new TypeError("fetch failed");
  const client = new ZendeskClient(
    clientFor("http://127.0.0.1:1").config,
    async () => {
      throw refused;
    },
  );
  await assert.rejects(client.request("/tickets.json"), (error) => error === refused);
});

test("the limit is 30 seconds unless a usable value is set", (ctx) => {
  const previous = process.env.ZENDESK_REQUEST_TIMEOUT_MS;
  ctx.after(() => {
    if (previous === undefined) delete process.env.ZENDESK_REQUEST_TIMEOUT_MS;
    else process.env.ZENDESK_REQUEST_TIMEOUT_MS = previous;
  });
  delete process.env.ZENDESK_REQUEST_TIMEOUT_MS;
  assert.equal(requestTimeoutMs(), 30_000);
  for (const [value, expected] of [
    ["1000", 1_000],
    ["300000", 300_000],
    ["999", 30_000],
    ["300001", 30_000],
    ["soon", 30_000],
  ] as const) {
    process.env.ZENDESK_REQUEST_TIMEOUT_MS = value;
    assert.equal(requestTimeoutMs(), expected, value);
  }
});
