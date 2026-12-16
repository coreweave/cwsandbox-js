// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { randomUUID } from "node:crypto";

import type { SandboxClient } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import { logProcessResult, smokeConfig, withDedicatedTaggedSandbox } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;
const MOUNT_PATH = "/workspace";
const snapshotTimeoutMs = 10 * 60 * 1000;

describeWithCredentials("live snapshot-on-stop smoke", { sequential: true }, () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  it(
    "snapshots the scratch mount on stop and restores it",
    async () => {
      const payload = `hello from snapshot-on-stop smoke ${randomUUID()}`;
      let snapshotId: string | undefined;

      try {
        await withDedicatedTaggedSandbox(
          client,
          {
            create: (tag) =>
              client.create({
                fileSystemSnapshot: { mountPath: MOUNT_PATH, size: "1Gi" },
                maxLifetimeSeconds: 600,
                tags: [tag],
              }),
            waitUntilRunning: true,
          },
          async (source) => {
            console.log(`Started sandbox: ${source.sandboxId}`);
            const write = await source.exec([
              "sh",
              "-c",
              `echo '${payload}' > ${MOUNT_PATH}/data.txt`,
            ]);
            logProcessResult("seed scratch mount", write);
            expect(write.exitCode).toBe(0);

            await source.stop({
              requestId: randomUUID(),
              snapshotOnStop: true,
              snapshotScope: "user",
            });
            snapshotId = source.fileSystemSnapshotId;
            console.log("snapshot on stop", { snapshotId, status: source.status });
            expect(snapshotId).toMatch(/\S/);
            expect(["completed", "failed", "terminated"]).toContain(source.status);

            const snapshot = await client.getSnapshot(snapshotId ?? "");
            expect(snapshot).toMatchObject({
              sourceSandboxId: source.sandboxId,
              state: "ready",
              trigger: "on_delete",
              scope: "user",
            });
          },
        );

        const restoreFromSnapshotId = snapshotId ?? "";
        await withDedicatedTaggedSandbox(
          client,
          {
            create: (tag) =>
              client.create({
                fileSystemSnapshot: { mountPath: MOUNT_PATH, restoreFromSnapshotId },
                maxLifetimeSeconds: 600,
                tags: [tag],
              }),
            waitUntilRunning: true,
          },
          async (restored) => {
            const read = await restored.exec(["cat", `${MOUNT_PATH}/data.txt`]);
            logProcessResult("restored scratch mount", read);
            expect(read.stdout).toContain(payload);
          },
        );
      } finally {
        if (snapshotId !== undefined) {
          await client.deleteSnapshot(snapshotId, { missingOk: true });
        }
      }
    },
    snapshotTimeoutMs,
  );
});
