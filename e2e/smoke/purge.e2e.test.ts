// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/**
 * Live smoke for purge. Purge stops every matching sandbox the caller can
 * reach, so this smoke only purges by a tag unique to the run, previews with a
 * dry run first, and never uses purgeAll.
 */

import type { Sandbox, SandboxClient, SandboxStatus } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import { smokeConfig, terminalStatuses, uniqueSmokeTag } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;
const purgeTestTimeoutMs = 300_000;

if (!smokeConfig.hasCredentials) {
  console.log("[purge-smoke] skip: CWSANDBOX_API_KEY is not set.");
}

function isStoppingOrTerminal(status: SandboxStatus): boolean {
  return status === "terminating" || terminalStatuses.has(status);
}

async function waitForStopping(sandbox: Sandbox, timeoutMs = 30_000): Promise<SandboxStatus> {
  const deadline = Date.now() + timeoutMs;
  let status = await sandbox.getStatus();
  while (!isStoppingOrTerminal(status) && Date.now() < deadline) {
    await new Promise((resolve) => {
      setTimeout(resolve, 1000);
    });
    status = await sandbox.getStatus();
  }
  return status;
}

describeWithCredentials("live purge smoke", () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  it(
    "counts this run's sandboxes on a dry run, then stops only them",
    async () => {
      const tags = [uniqueSmokeTag()];
      const started: Sandbox[] = [];
      try {
        for (let i = 0; i < 2; i += 1) {
          started.push(await client.create({ maxLifetimeSeconds: 300, tags }));
        }

        const preview = await client.purge({ dryRun: true, tags });
        expect(preview).toEqual({
          failedSandboxIds: [],
          purgeCount: 2,
          retryableFailedSandboxIds: [],
        });
        for (const sandbox of started) {
          await expect(sandbox.getStatus()).resolves.toBe("running");
        }

        const result = await client.purge({ tags });
        expect(result.purgeCount).toBe(2);
        expect(result.failedSandboxIds).toEqual([]);
        for (const sandbox of started) {
          expect(isStoppingOrTerminal(await waitForStopping(sandbox))).toBe(true);
        }

        // Stopping sandboxes are skipped, so nothing is left to purge.
        expect((await client.purge({ dryRun: true, tags })).purgeCount).toBe(0);
      } finally {
        await Promise.all(started.map((sandbox) => sandbox.delete({ missingOk: true })));
      }
    },
    purgeTestTimeoutMs,
  );
});
