import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PACKAGE_VERSION } from "./version.js";

function readJson(url: URL): Record<string, unknown> {
  return JSON.parse(readFileSync(url, "utf8")) as Record<string, unknown>;
}

const packageJson = readJson(new URL("../package.json", import.meta.url));

test("reports the version declared in package.json", () => {
  assert.equal(PACKAGE_VERSION, packageJson.version);
});

test("reports a semantic version", () => {
  assert.match(
    PACKAGE_VERSION,
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
  );
});

test("keeps the Codex plugin manifest version in step with package.json", () => {
  const pluginJson = readJson(
    new URL("../.codex-plugin/plugin.json", import.meta.url),
  );
  assert.equal(pluginJson.version, packageJson.version);
});

test("the package ships its licence and its notice", () => {
  // The packed list, because npm skips a file that is named but missing. The
  // scripts are off: prepack would rebuild dist while the tests run from it.
  const output = execFileSync(
    "npm",
    ["pack", "--dry-run", "--json", "--ignore-scripts"],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
      shell: process.platform === "win32",
    },
  );
  const paths = [...output.matchAll(/"path": "([^"]+)"/g)].map(([, path]) => path);
  assert.ok(paths.includes("LICENSE"));
  assert.ok(paths.includes("NOTICE"));
});
