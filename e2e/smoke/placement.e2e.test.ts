// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/**
 * Live smoke for placement modes. The CKS cases are opt-in with
 * CWSANDBOX_CKS_SMOKE=1 because they need CKS placement in the org of
 * CWSANDBOX_API_KEY. The spill case pins a runner that does not exist: the
 * backend rejects that as runner unavailability, which spills to serverless.
 */

import { randomUUID } from "node:crypto";

import {
  CWSandboxUnavailableError,
  type SandboxClient,
  type SandboxRunOptions,
  type SandboxStatus,
} from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import {
  rejectAndNarrow,
  smokeConfig,
  testTimeoutMs,
  withDedicatedTaggedSandbox,
} from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;
const hasCksSmoke = process.env["CWSANDBOX_CKS_SMOKE"] === "1";
const maxLifetimeSeconds = 300;
const missingRunnerId = "cwsandbox-js-smoke-missing-runner";

if (!smokeConfig.hasCredentials) {
  console.log("[placement-smoke] skip: CWSANDBOX_API_KEY is not set.");
}

describeWithCredentials("live placement smoke", { sequential: true }, () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  function startAndExec(
    options: SandboxRunOptions,
  ): Promise<{ exitCode: number; status: SandboxStatus | undefined }> {
    return withDedicatedTaggedSandbox(
      client,
      { create: (tag) => client.create({ ...options, maxLifetimeSeconds, tags: [tag] }) },
      async (sandbox) => {
        console.log(`Started sandbox: ${sandbox.sandboxId}`, options);
        const result = await sandbox.exec(["true"]);
        return { exitCode: result.exitCode, status: sandbox.status };
      },
    );
  }

  it.each<SandboxRunOptions>([
    { placementMode: "serverless" },
    { placementSpillover: "serverless_then_cks" },
  ])(
    "reaches running with %j",
    async (options) => {
      await expect(startAndExec(options)).resolves.toEqual({ exitCode: 0, status: "running" });
    },
    testTimeoutMs,
  );

  it.skipIf(!hasCksSmoke)(
    "reaches running with placementMode cks",
    async () => {
      await expect(startAndExec({ placementMode: "cks" })).resolves.toEqual({
        exitCode: 0,
        status: "running",
      });
    },
    testTimeoutMs,
  );

  it.skipIf(!hasCksSmoke)(
    "spills to serverless when the pinned CKS runner does not exist",
    async () => {
      const pinned = { placementMode: "cks", runnerIds: [missingRunnerId] } as const;
      const error = await rejectAndNarrow(
        () => startAndExec(pinned),
        (caught): caught is CWSandboxUnavailableError =>
          caught instanceof CWSandboxUnavailableError,
      );
      expect(error.reason).toBe("CWSANDBOX_RUNNER_UNAVAILABLE");

      await expect(
        startAndExec({ ...pinned, placementSpillover: "cks_then_serverless" }),
      ).resolves.toEqual({ exitCode: 0, status: "running" });
    },
    testTimeoutMs,
  );

  it.skipIf(!hasCksSmoke)(
    "returns the same sandbox when a create that spilled is repeated with its requestId",
    async () => {
      const options = {
        maxLifetimeSeconds,
        placementMode: "cks",
        placementSpillover: "cks_then_serverless",
        requestId: randomUUID(),
        runnerIds: [missingRunnerId],
      } as const;
      let tags: string[] = [];

      await withDedicatedTaggedSandbox(
        client,
        {
          create: (tag) => {
            tags = [tag];
            return client.create({ ...options, tags });
          },
        },
        async (sandbox) => {
          const again = await client.create({ ...options, tags });
          console.log("spilled create repeated", {
            first: sandbox.sandboxId,
            second: again.sandboxId,
          });
          expect(again.sandboxId).toBe(sandbox.sandboxId);
        },
      );
    },
    testTimeoutMs,
  );
});
