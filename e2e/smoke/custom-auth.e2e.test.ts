// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/**
 * Live smoke for per-client custom auth: a strategy that returns the API key,
 * a strategy that returns the W&B headers, and a strategy with a bad key.
 */

import {
  CWSandboxAuthenticationError,
  CWSandboxConfigurationError,
  type SandboxAuthHeaders,
  type SandboxAuthStrategy,
  type SandboxClient,
} from "@coreweave/cwsandbox";
import { createSandboxClient } from "@coreweave/cwsandbox/node";
import { toWandbMetadata } from "@coreweave/cwsandbox/wandb";
import { describe, expect, it } from "vitest";

import { smokeConfig, testTimeoutMs, uniqueSmokeTag } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;

if (!smokeConfig.hasCredentials) {
  console.log("[custom-auth-smoke] skip: CWSANDBOX_API_KEY is not set.");
}

describeWithCredentials("live custom auth smoke", { sequential: true }, () => {
  it(
    "runs a sandbox with a strategy that returns the API key",
    async () => {
      const strategy = countingStrategy(() => ({
        Authorization: `Bearer ${process.env["CWSANDBOX_API_KEY"]?.trim() ?? ""}`,
      }));
      const client = clientWithAuth(strategy, process.env["CWSANDBOX_BASE_URL"]);

      const result = await runHello(client, "hello from custom auth");

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("hello from custom auth");
      // Create, readiness, exec and stop each ask the strategy again.
      expect(strategy.calls()).toBeGreaterThan(1);
    },
    testTimeoutMs,
  );

  it(
    "fails with CWSandboxAuthenticationError when the strategy returns a bad key",
    async () => {
      const client = clientWithAuth(
        { headers: () => ({ authorization: "Bearer invalid-custom-auth-smoke-key" }) },
        process.env["CWSANDBOX_BASE_URL"],
      );

      await expect(client.list({ timeoutMs: 30_000 })).rejects.toBeInstanceOf(
        CWSandboxAuthenticationError,
      );
    },
    testTimeoutMs,
  );
});

describe("live custom W&B auth smoke", { sequential: true }, () => {
  it(
    "runs a sandbox with a strategy that returns the W&B headers",
    async (ctx) => {
      try {
        toWandbMetadata();
      } catch (error) {
        if (error instanceof CWSandboxConfigurationError) {
          ctx.skip(error.message);
          return;
        }
        throw error;
      }
      const strategy = countingStrategy(() => toWandbMetadata());
      const client = clientWithAuth(strategy, process.env["WANDB_SANDBOX_BASE_URL"]);

      const result = await runHello(client, "hello from custom wandb auth");

      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("hello from custom wandb auth");
      expect(strategy.calls()).toBeGreaterThan(1);
    },
    testTimeoutMs,
  );
});

function countingStrategy(
  headers: () => SandboxAuthHeaders,
): SandboxAuthStrategy & { readonly calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    headers() {
      calls += 1;
      return headers();
    },
  };
}

function clientWithAuth(auth: SandboxAuthStrategy, baseUrl: string | undefined): SandboxClient {
  const trimmed = baseUrl?.trim();
  return createSandboxClient({ auth, ...(trimmed ? { baseUrl: trimmed } : {}) });
}

function runHello(client: SandboxClient, message: string) {
  return client.withSandbox(
    async (sandbox) => sandbox.commands.run(["python", "-c", `print(${JSON.stringify(message)})`]),
    { maxLifetimeSeconds: 300, tags: [uniqueSmokeTag()] },
  );
}
