// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxValidationError,
} from "./errors.js";
import type { BuildLogs } from "./public/sandbox.js";
import { createClient, createFakeTransport } from "./test/helpers.js";
import type { GetBuildLogsRequest } from "./transport/types.js";

const SIGNATURE = "sekret-signature-0123456789abcdef";
const QUERY = `X-Amz-Credential=key%2F20261130&X-Amz-Signature=${SIGNATURE}`;
const EXPIRES = new Date("2026-11-30T12:05:00.000Z");
const LOG = Buffer.from("#5 [build 2/3] RUN make\nmake: *** [all] Error 2\n");

async function buildLogsFor(url: string, expireTime: Date | null = EXPIRES): Promise<BuildLogs> {
  const client = createClient({
    ...createFakeTransport(),
    async getBuildLogs() {
      return { url, ...(expireTime === null ? {} : { expireTime }) };
    },
  });
  const sandbox = await client.run(["sleep"], { waitUntilRunning: false });
  return sandbox.getBuildLogs("api");
}

function expectNoUrl(text: string, url: string): void {
  expect(text).not.toContain(url);
  expect(text).not.toContain(SIGNATURE);
}

async function captureError(promise: Promise<unknown>): Promise<CWSandboxTransportError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(CWSandboxTransportError);
  return error as CWSandboxTransportError;
}

describe("sandbox.getBuildLogs", () => {
  it("sends the sandbox ID, service, and request options", async () => {
    const requests: GetBuildLogsRequest[] = [];
    const controller = new AbortController();
    const client = createClient({
      ...createFakeTransport(),
      async getBuildLogs(request) {
        requests.push(request);
        return { url: "https://storage.example.com/log", expireTime: EXPIRES };
      },
    });
    const sandbox = await client.run(["sleep"], { waitUntilRunning: false });

    const logs = await sandbox.getBuildLogs("api", { signal: controller.signal, timeoutMs: 5 });

    expect(requests).toEqual([
      {
        sandboxId: sandbox.sandboxId,
        service: "api",
        signal: controller.signal,
        timeoutMs: 5,
      },
    ]);
    expect(logs.url).toBe("https://storage.example.com/log");
    expect(logs.expireTime).toEqual(EXPIRES);
  });

  it("leaves expireTime undefined when the server omits it", async () => {
    const logs = await buildLogsFor("https://storage.example.com/log", null);

    expect(logs.expireTime).toBeUndefined();
  });

  it("rejects an empty service before calling the server", async () => {
    const requests: GetBuildLogsRequest[] = [];
    const client = createClient({
      ...createFakeTransport(),
      async getBuildLogs(request) {
        requests.push(request);
        return { url: "https://storage.example.com/log" };
      },
    });
    const sandbox = await client.run(["sleep"], { waitUntilRunning: false });

    await expect(sandbox.getBuildLogs("")).rejects.toBeInstanceOf(CWSandboxValidationError);
    expect(requests).toEqual([]);
  });
});

describe("BuildLogs redaction", () => {
  it("keeps the URL out of string, JSON, spread, and inspect output", async () => {
    const url = `https://storage.example.com/log?${QUERY}`;
    const logs = await buildLogsFor(url);

    const outputs = [
      String(logs),
      `${logs}`,
      JSON.stringify(logs),
      JSON.stringify({ ...logs }),
      inspect(logs),
      inspect(logs, { depth: Infinity, getters: true, showHidden: true }),
      inspect({ nested: [logs] }),
    ];
    for (const output of outputs) {
      expectNoUrl(output, url);
    }
    expect(String(logs)).toBe(
      "BuildLogs { url: <redacted>, expireTime: 2026-11-30T12:05:00.000Z }",
    );
    expect(inspect(logs)).toBe(String(logs));
    expect(Object.keys(logs)).toEqual(["expireTime"]);
    expect(JSON.parse(JSON.stringify(logs))).toEqual({ expireTime: EXPIRES.toISOString() });
    expect(logs.url).toBe(url);
  });
});

describe("BuildLogs.text", () => {
  let server: Server;
  let base: string;
  let seen: { readonly path: string; readonly headers: IncomingHttpHeaders }[];

  beforeEach(async () => {
    seen = [];
    server = createServer((request, response) => {
      const path = request.url ?? "";
      seen.push({ headers: request.headers, path });
      const route = path.split("?")[0];
      if (route === "/log") {
        response.writeHead(200, { "content-type": "text/plain" }).end(LOG);
      } else if (route === "/redirect") {
        response.writeHead(302, { location: `/elsewhere?${QUERY}` }).end();
      } else if (route === "/hang") {
        // Never answers; the client's timeout ends the request.
      } else {
        // Object storage error bodies can echo the request.
        response.writeHead(403).end(`<Error>AccessDenied ${path}</Error>`);
      }
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  });

  it("downloads the log without SDK credentials", async () => {
    const logs = await buildLogsFor(`${base}/log?${QUERY}`);

    await expect(logs.text()).resolves.toBe(LOG.toString("utf8"));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.path).toBe(`/log?${QUERY}`);
    const headers = Object.keys(seen[0]?.headers ?? {});
    for (const name of ["authorization", "cookie", "x-api-key", "x-wandb-api-key"]) {
      expect(headers).not.toContain(name);
    }
  });

  it.each([
    ["/expired", 403],
    ["/redirect", 302],
  ])("reports %s as HTTP %i without the URL", async (path, status) => {
    const url = `${base}${path}?${QUERY}`;
    const logs = await buildLogsFor(url);

    const error = await captureError(logs.text());

    expect(error.transportCode).toBe(status);
    expect(error.transport).toBe("fetch");
    expect(error.message).toContain(`HTTP ${String(status)}`);
    expect(error.cause).toBeUndefined();
    expectNoUrl(error.message, url);
    expectNoUrl(inspect(error, { depth: Infinity, showHidden: true }), url);
    expect(seen.map((request) => request.path.split("?")[0])).toEqual([path]);
  });

  it.each([
    ["non-http scheme", `file:///etc/passwd?${QUERY}`],
    ["invalid URL", `https://exa mple.com/log?${QUERY}`],
    ["connection refused", `http://127.0.0.1:1/log?${QUERY}`],
  ])("hides the URL on a %s failure", async (_name, url) => {
    const logs = await buildLogsFor(url);

    const error = await captureError(logs.text());

    expect(error.cause).toBeUndefined();
    expectNoUrl(error.message, url);
    expectNoUrl(inspect(error, { depth: Infinity, showHidden: true }), url);
  });

  it("throws CWSandboxTimeoutError when timeoutMs runs out", async () => {
    const url = `${base}/hang?${QUERY}`;
    const logs = await buildLogsFor(url);

    const error = await captureError(logs.text({ timeoutMs: 50 }));

    expect(error).toBeInstanceOf(CWSandboxTimeoutError);
    expect(error.cause).toBeUndefined();
    expectNoUrl(inspect(error, { depth: Infinity, showHidden: true }), url);
  });

  it("rethrows the caller's abort reason", async () => {
    const logs = await buildLogsFor(`${base}/hang?${QUERY}`);
    const controller = new AbortController();
    const reason = new Error("caller gave up");

    const pending = logs.text({ signal: controller.signal });
    controller.abort(reason);

    await expect(pending).rejects.toBe(reason);
  });
});
