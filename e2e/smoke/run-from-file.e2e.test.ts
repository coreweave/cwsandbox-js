// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/**
 * Live smoke for runFromFile / withSandboxFromFile.
 *
 * Redis + Python API + Ubuntu primary: running means the health chain passed.
 * Exec from main resolves service hostnames on loopback, PINGs Redis, and
 * fetches /health on the api hostname (PONG from Redis).
 *
 * Container engine mode runs a two-service file under Docker Compose and
 * checks that stopping one service leaves the other running and reachable.
 *
 * Build logs: a pull-only sandbox has no failed build, so getBuildLogs throws
 * the documented NOT_FOUND (deployments that build Compose services) or
 * NOT_IMPLEMENTED (the others). A real failed build is not exercised here.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CWSandboxNotFoundError,
  CWSandboxTransportError,
  type Sandbox,
  type SandboxClient,
} from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import { logCaughtError, logProcessResult, smokeConfig, uniqueSmokeTag } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;
const LOG_PREFIX = "[from-file-smoke]";
const composePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "testdata",
  "cache-api.docker-compose.yaml",
);
const fromFileWaitTimeoutMs = 150_000;
const fromFileTestTimeoutMs = 180_000;
const engineWaitTimeoutMs = 540_000;
const engineTestTimeoutMs = 600_000;
const engineCompose = new TextEncoder().encode(`services:
  main:
    image: alpine:3.20
    command: ["sleep", "3600"]
  helper:
    image: alpine:3.20
    command: ["sh", "-c", "echo ready > /tmp/evidence && exec sleep 3600"]
    healthcheck:
      test: ["CMD", "test", "-f", "/tmp/evidence"]
      interval: 2s
      retries: 30
`);
const defaultResources = {
  limits: { cpu: "500m", memory: "256Mi" },
  requests: { cpu: "500m", memory: "256Mi" },
} as const;
const httpGet = `
set -euo pipefail
exec 3<>/dev/tcp/api/8080
printf 'GET /health HTTP/1.0\\r\\nHost: api\\r\\n\\r\\n' >&3
cat <&3
`;
// Redis keeps the TCP connection open after +PONG; `cat` would hang until the
// exec deadline. Read one RESP line, then close the fd.
const redisPing = `
set -euo pipefail
exec 3<>/dev/tcp/cache/6379
printf 'PING\\r\\n' >&3
IFS= read -r -u 3 reply
printf '%s\\n' "$reply"
exec 3<&- 3>&-
`;

if (!smokeConfig.hasCredentials) {
  console.log(`${LOG_PREFIX} skip: CWSANDBOX_API_KEY is not set.`);
}

describeWithCredentials("live runFromFile smoke", { sequential: true }, () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  it(
    "starts dependent Compose services and talks over loopback once running",
    async () => {
      const startedAt = Date.now();
      logFromFileSmoke("runFromFile", { composePath });
      let sandbox: Sandbox | undefined;
      try {
        sandbox = await client.runFromFile(composePath, {
          defaultResources,
          maxLifetimeSeconds: 600,
          primaryService: "main",
          tags: [uniqueSmokeTag()],
          timeoutMs: fromFileWaitTimeoutMs,
        });
        logFromFileSmoke("sandbox started", {
          elapsedMs: Date.now() - startedAt,
          sandboxId: sandbox.sandboxId,
        });
        expect(sandbox.status).toBe("running");

        const hostsCache = await sandbox.commands.run(["getent", "hosts", "cache"]);
        logProcessResult("getent hosts cache", hostsCache);
        expect(hostsCache.exitCode).toBe(0);
        expect(hostsCache.stdout).toContain("127.0.0.1");

        const hostsApi = await sandbox.commands.run(["getent", "hosts", "api"]);
        logProcessResult("getent hosts api", hostsApi);
        expect(hostsApi.exitCode).toBe(0);
        expect(hostsApi.stdout).toContain("127.0.0.1");

        const ping = await sandbox.commands.run(["bash", "-c", redisPing]);
        logProcessResult("redis PING", ping);
        expect(ping.exitCode).toBe(0);
        expect(ping.stdout).toContain("+PONG");

        const health = await sandbox.commands.run(["bash", "-c", httpGet]);
        logProcessResult("api /health", health);
        expect(health.exitCode).toBe(0);
        expect(health.stdout).toContain("PONG");
      } catch (error) {
        logCaughtError(`${LOG_PREFIX} sandbox path`, error);
        throw error;
      } finally {
        logFromFileSmoke("delete sandbox", { sandboxId: sandbox?.sandboxId ?? null });
        await sandbox?.delete({ missingOk: true });
        logFromFileSmoke("done", { elapsedMs: Date.now() - startedAt });
      }
    },
    fromFileTestTimeoutMs,
  );

  it(
    "runs withSandboxFromFile and stops the sandbox after the callback",
    async () => {
      const startedAt = Date.now();
      logFromFileSmoke("withSandboxFromFile");
      let sandboxId: string | undefined;
      try {
        const stdout = await client.withSandboxFromFile(
          composePath,
          async (sandbox) => {
            sandboxId = sandbox.sandboxId;
            logFromFileSmoke("sandbox started", {
              elapsedMs: Date.now() - startedAt,
              sandboxId,
            });
            const hosts = await sandbox.commands.run(["getent", "hosts", "cache"]);
            logProcessResult("getent hosts cache withSandboxFromFile", hosts);
            return hosts.stdout;
          },
          {
            defaultResources,
            maxLifetimeSeconds: 600,
            primaryService: "main",
            tags: [uniqueSmokeTag()],
            timeoutMs: fromFileWaitTimeoutMs,
          },
        );
        expect(stdout).toContain("127.0.0.1");
      } catch (error) {
        logCaughtError(`${LOG_PREFIX} withSandboxFromFile path`, error);
        throw error;
      } finally {
        if (sandboxId !== undefined) {
          logFromFileSmoke("delete leftover after stop", { sandboxId });
          await client.delete(sandboxId, { missingOk: true });
        }
        logFromFileSmoke("done", { elapsedMs: Date.now() - startedAt });
      }
    },
    fromFileTestTimeoutMs,
  );

  it(
    "runs Compose under the container engine and stops services independently",
    async () => {
      const startedAt = Date.now();
      logFromFileSmoke("runFromFile container_engine");
      let sandbox: Sandbox | undefined;
      try {
        sandbox = await client.runFromFile(engineCompose, {
          control: "container_engine",
          defaultResources,
          maxLifetimeSeconds: 600,
          tags: [uniqueSmokeTag()],
          timeoutMs: engineWaitTimeoutMs,
        });
        logFromFileSmoke("sandbox started", {
          elapsedMs: Date.now() - startedAt,
          sandboxId: sandbox.sandboxId,
        });
        expect(sandbox.status).toBe("running");
        expect(sandbox.control).toBe("container_engine");

        const stop = await sandbox.commands.run(["docker", "compose", "stop", "-t", "1", "main"]);
        logProcessResult("docker compose stop main", stop);
        expect(stop.exitCode).toBe(0);

        const running = await sandbox.commands.run([
          "docker",
          "compose",
          "ps",
          "--services",
          "--status",
          "running",
        ]);
        logProcessResult("docker compose ps running", running);
        expect(running.exitCode).toBe(0);
        expect(running.stdout.split(/\s+/).filter(Boolean)).toEqual(["helper"]);

        const evidence = await sandbox.commands.run([
          "docker",
          "compose",
          "exec",
          "-T",
          "helper",
          "cat",
          "/tmp/evidence",
        ]);
        logProcessResult("docker compose exec helper", evidence);
        expect(evidence.exitCode).toBe(0);
        expect(evidence.stdout.trim()).toBe("ready");
      } catch (error) {
        logCaughtError(`${LOG_PREFIX} container engine path`, error);
        throw error;
      } finally {
        logFromFileSmoke("delete sandbox", { sandboxId: sandbox?.sandboxId ?? null });
        await sandbox?.delete({ missingOk: true });
        logFromFileSmoke("done", { elapsedMs: Date.now() - startedAt });
      }
    },
    engineTestTimeoutMs,
  );

  it(
    "reports no build logs for a sandbox without a build",
    async () => {
      logFromFileSmoke("getBuildLogs without a build");
      let sandbox: Sandbox | undefined;
      try {
        sandbox = await client.runFromFile(engineCompose, {
          defaultResources,
          maxLifetimeSeconds: 300,
          primaryService: "main",
          tags: [uniqueSmokeTag()],
          waitUntilRunning: false,
        });

        const error: unknown = await sandbox.getBuildLogs("main").then(
          () => undefined,
          (caught: unknown) => caught,
        );
        logCaughtError(`${LOG_PREFIX} getBuildLogs`, error);
        expect(error).toBeInstanceOf(CWSandboxTransportError);
        const reason = (error as CWSandboxTransportError).reason;
        expect(["CWSANDBOX_BUILD_LOGS_NOT_FOUND", "CWSANDBOX_NOT_IMPLEMENTED"]).toContain(reason);
        expect(error).toBeInstanceOf(
          reason === "CWSANDBOX_BUILD_LOGS_NOT_FOUND"
            ? CWSandboxNotFoundError
            : CWSandboxTransportError,
        );
      } finally {
        logFromFileSmoke("delete sandbox", { sandboxId: sandbox?.sandboxId ?? null });
        await sandbox?.delete({ missingOk: true });
      }
    },
    fromFileTestTimeoutMs,
  );
});

function logFromFileSmoke(step: string, detail?: Record<string, unknown>): void {
  if (detail === undefined) {
    console.log(`${LOG_PREFIX} ${step}`);
    return;
  }
  console.log(`${LOG_PREFIX} ${step}`, detail);
}
