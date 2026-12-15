// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { randomUUID } from "node:crypto";

import { CWSandboxNotFoundError, isSnapshotError, type SandboxClient } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import { logProcessResult, smokeConfig, withDedicatedTaggedSandbox } from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;
const MOUNT_PATH = "/workspace";
const NAMED_MOUNT_PATH = "/data";
const NAMED_VOLUME = "data";
const snapshotTimeoutMs = 10 * 60 * 1000;

describeWithCredentials("live file-system snapshot smoke", { sequential: true }, () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  it("reports an unknown snapshot ID as a not-found snapshot error", async () => {
    const error: unknown = await client
      .getSnapshot(`missing-${randomUUID()}`)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxNotFoundError);
    expect(isSnapshotError(error)).toBe(true);
    expect((error as CWSandboxNotFoundError).reason).toBe("CWSANDBOX_FSS_NOT_FOUND");
  });

  it(
    "writes on a scratch mount, snapshots, restores, and deletes the snapshot",
    async () => {
      const payload = `hello from snapshot smoke ${randomUUID()}`;
      const snapshotIds: string[] = [];

      try {
        let snapshotId: string | undefined;
        let sourceSandboxId: string | undefined;

        await withDedicatedTaggedSandbox(
          client,
          {
            create: (tag) =>
              client.create({
                fileSystemSnapshot: {
                  mountPath: MOUNT_PATH,
                  size: "1Gi",
                },
                maxLifetimeSeconds: 600,
                tags: [tag],
              }),
            waitUntilRunning: true,
          },
          async (source) => {
            sourceSandboxId = source.sandboxId;
            console.log(`Started sandbox: ${source.sandboxId}`);

            const write = await source.exec([
              "sh",
              "-c",
              `echo '${payload}' > ${MOUNT_PATH}/data.txt`,
            ]);
            logProcessResult("seed scratch mount", write);
            expect(write.exitCode).toBe(0);

            const snapshot = await source.snapshot({ scope: "user" });
            snapshotId = snapshot.snapshotId;
            snapshotIds.push(snapshot.snapshotId);
            expect(snapshot.snapshotId).toMatch(/\S/);
            expect(snapshot.state).toBe("ready");
            expect(snapshot.scope).toBe("user");
            expect(snapshot.createUserId).toMatch(/\S/);
            console.log("created snapshot", {
              objectBucket: snapshot.objectBucket,
              snapshotId: snapshot.snapshotId,
              sizeBytes: snapshot.sizeBytes,
              sourceSandboxId: source.sandboxId,
              state: snapshot.state,
              trigger: snapshot.trigger,
            });
          },
        );

        expect(snapshotId).toBeDefined();
        expect(sourceSandboxId).toBeDefined();
        if (snapshotId === undefined || sourceSandboxId === undefined) {
          return;
        }
        const restoreFromSnapshotId = snapshotId;
        const expectedSourceSandboxId = sourceSandboxId;

        const inspected = await client.getSnapshot(restoreFromSnapshotId);
        expect(inspected.snapshotId).toBe(restoreFromSnapshotId);
        expect(inspected.state).toBe("ready");
        expect(inspected.sourceSandboxId).toBe(expectedSourceSandboxId);

        expect(inspected.scope).toBe("user");
        const listed = await client.listSnapshots({
          sourceSandboxId: expectedSourceSandboxId,
          scope: "user",
        });
        expect(listed).toMatchObject([
          {
            snapshotId: restoreFromSnapshotId,
            scope: "user",
            createUserId: inspected.createUserId,
          },
        ]);
        const shared = await client.listSnapshots({
          sourceSandboxId: expectedSourceSandboxId,
          scope: "tenant_org",
        });
        expect(shared).toEqual([]);

        await withDedicatedTaggedSandbox(
          client,
          {
            create: (tag) =>
              client.create({
                fileSystemSnapshot: {
                  mountPath: MOUNT_PATH,
                  restoreFromSnapshotId,
                },
                maxLifetimeSeconds: 600,
                tags: [tag],
              }),
            waitUntilRunning: true,
          },
          async (restored) => {
            console.log(`Started sandbox: ${restored.sandboxId}`);
            expect(restored.sandboxId).not.toBe(expectedSourceSandboxId);

            const read = await restored.exec(["cat", `${MOUNT_PATH}/data.txt`]);
            logProcessResult("restored scratch mount", read);
            expect(read.exitCode).toBe(0);
            expect(read.stdout).toContain(payload);
          },
        );

        await client.deleteSnapshot(snapshotId);
        await expect(
          client.deleteSnapshot(snapshotId, { missingOk: true }),
        ).resolves.toBeUndefined();
      } finally {
        await Promise.all(snapshotIds.map((id) => client.deleteSnapshot(id, { missingOk: true })));
      }
    },
    snapshotTimeoutMs,
  );

  it(
    "snapshots and restores a named scratch volume that is not workspace",
    async () => {
      const payload = `hello from named volume smoke ${randomUUID()}`;
      const snapshotIds: string[] = [];

      try {
        let snapshotId: string | undefined;
        let sourceSandboxId: string | undefined;

        await withDedicatedTaggedSandbox(
          client,
          {
            create: (tag) =>
              client.create({
                volumes: [
                  {
                    mountPath: NAMED_MOUNT_PATH,
                    name: NAMED_VOLUME,
                    size: "1Gi",
                  },
                ],
                maxLifetimeSeconds: 600,
                tags: [tag],
              }),
            waitUntilRunning: true,
          },
          async (source) => {
            sourceSandboxId = source.sandboxId;
            console.log(`Started named-volume sandbox: ${source.sandboxId}`);

            const write = await source.exec([
              "sh",
              "-c",
              `echo '${payload}' > ${NAMED_MOUNT_PATH}/data.txt`,
            ]);
            logProcessResult("seed named scratch mount", write);
            expect(write.exitCode).toBe(0);

            const snapshot = await source.snapshot();
            snapshotId = snapshot.snapshotId;
            snapshotIds.push(snapshot.snapshotId);
            expect(snapshot.snapshotId).toMatch(/\S/);
            expect(snapshot.state).toBe("ready");
            expect(snapshot.scope).toBe("tenant_org");
            console.log("created named-volume snapshot", {
              objectBucket: snapshot.objectBucket,
              snapshotId: snapshot.snapshotId,
              sizeBytes: snapshot.sizeBytes,
              sourceSandboxId: source.sandboxId,
              sourceVolumeName: snapshot.sourceVolumeName,
              state: snapshot.state,
              trigger: snapshot.trigger,
            });
          },
        );

        expect(snapshotId).toBeDefined();
        expect(sourceSandboxId).toBeDefined();
        if (snapshotId === undefined || sourceSandboxId === undefined) {
          return;
        }
        const restoreFromSnapshotId = snapshotId;
        const expectedSourceSandboxId = sourceSandboxId;

        await withDedicatedTaggedSandbox(
          client,
          {
            create: (tag) =>
              client.create({
                volumes: [
                  {
                    mountPath: NAMED_MOUNT_PATH,
                    name: NAMED_VOLUME,
                    restoreFromSnapshotId,
                  },
                ],
                maxLifetimeSeconds: 600,
                tags: [tag],
              }),
            waitUntilRunning: true,
          },
          async (restored) => {
            console.log(`Started restored named-volume sandbox: ${restored.sandboxId}`);
            expect(restored.sandboxId).not.toBe(expectedSourceSandboxId);

            const read = await restored.exec(["cat", `${NAMED_MOUNT_PATH}/data.txt`]);
            logProcessResult("restored named scratch mount", read);
            expect(read.exitCode).toBe(0);
            expect(read.stdout).toContain(payload);
          },
        );

        await client.deleteSnapshot(snapshotId);
        await expect(
          client.deleteSnapshot(snapshotId, { missingOk: true }),
        ).resolves.toBeUndefined();
      } finally {
        await Promise.all(snapshotIds.map((id) => client.deleteSnapshot(id, { missingOk: true })));
      }
    },
    snapshotTimeoutMs,
  );

  it(
    "lists only the snapshots of the requested source sandbox",
    async () => {
      const snapshotIds: string[] = [];
      const snapshotFromNewSandbox = () =>
        withDedicatedTaggedSandbox(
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
            const snapshot = await source.snapshot();
            snapshotIds.push(snapshot.snapshotId);
            return snapshot;
          },
        );

      const pending = [snapshotFromNewSandbox(), snapshotFromNewSandbox()] as const;
      try {
        const [first, second] = await Promise.all(pending);
        const sourceId = first.sourceSandboxId;
        if (sourceId === undefined) {
          throw new Error("Expected a source sandbox ID.");
        }
        expect(sourceId).not.toBe(second.sourceSandboxId);

        const listed = await client.listSnapshots({ sourceSandboxId: sourceId });
        expect(listed.map((row) => row.snapshotId)).toEqual([first.snapshotId]);
        expect(listed[0]?.sourceSandboxId).toBe(sourceId);
      } finally {
        await Promise.allSettled(pending);
        await Promise.all(snapshotIds.map((id) => client.deleteSnapshot(id, { missingOk: true })));
      }
    },
    snapshotTimeoutMs,
  );
});
