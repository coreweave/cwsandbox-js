// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/**
 * Live smoke for the snapshot bucket config. Read-only on purpose: setting
 * the config changes it for the whole organization, so this never calls
 * `setSnapshotBucketConfig`.
 */

import type { SandboxClient } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import { smokeConfig, testTimeoutMs } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;

describeWithCredentials("live snapshot bucket config smoke", () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  it(
    "reads the organization's snapshot bucket config",
    async () => {
      const config = await client.getSnapshotBucketConfig();
      console.log("snapshot bucket config", config);

      expect(["unspecified", "cw_managed", "bring_your_own"]).toContain(config.mode);
      // Your own bucket is named; the managed one leaves bucketName unset.
      expect(config.mode === "bring_your_own").toBe(config.bucketName !== undefined);
    },
    testTimeoutMs,
  );
});
