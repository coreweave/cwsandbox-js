// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/** Live smoke for runner discovery. Read-only: it creates nothing. */

import { CWSandboxNotFoundError, type SandboxClient } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import { smokeConfig, testTimeoutMs } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;

describeWithCredentials("live runner discovery smoke", () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  it(
    "lists runners and gets one of them",
    async () => {
      const runners = await client.listRunners({ includeResources: true });
      console.log(
        "runners",
        runners.map((runner) => ({
          healthy: runner.healthy,
          isShared: runner.isShared,
          resources: runner.resources !== undefined,
          runnerId: runner.runnerId,
          visibilities: runner.supportedServiceVisibilities,
        })),
      );
      expect(runners.length).toBeGreaterThan(0);
      for (const runner of runners) {
        expect(runner.runnerId).toMatch(/\S/);
        expect(runner.organizationId).toMatch(/\S/);
      }

      const first = runners[0];
      if (first === undefined) {
        return;
      }
      const runner = await client.getRunner(first.runnerId, {
        organizationId: first.organizationId,
      });
      expect(runner.runnerId).toBe(first.runnerId);
      expect(runner.organizationId).toBe(first.organizationId);
    },
    testTimeoutMs,
  );

  it(
    "throws not-found for an unknown runner",
    async () => {
      const [first] = await client.listRunners();
      const organizationId = first?.organizationId ?? "unknown-org";

      await expect(
        client.getRunner(`missing-runner-${Date.now().toString(36)}`, { organizationId }),
      ).rejects.toBeInstanceOf(CWSandboxNotFoundError);
    },
    testTimeoutMs,
  );
});
