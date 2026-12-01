// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: BSD-3-Clause
// SPDX-PackageName: cwsandbox

/**
 * Volumes — create a managed Volume, share it between two sandboxes, delete it.
 *
 * Demonstrates:
 * - client.createVolume with the default managed source, and the pvc shape
 * - client.waitUntilVolumeReady before mounting
 * - mounting with `volumes: [{ name, volumeId, mountPath }]`; `name` is the
 *   sandbox-local alias, `volumeId` is the Volume
 * - a second sandbox reading what the first wrote
 * - client.getVolume / attachedSandboxCount while both are attached
 * - client.deleteVolume, which is refused with CWSandboxVolumeInUseError
 *   until mounts have detached and their storage credentials have expired
 *
 * Managed Volumes are gated per-organization. VOLUME_ID overrides the name of
 * the Volume this script creates and deletes; it must not already exist.
 */

import { CWSandboxVolumeInUseError } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";

const MOUNT_PATH = "/mnt/data";

async function main(): Promise<void> {
  const client = createSandboxClientFromEnv();
  const volumeId = process.env.VOLUME_ID ?? `example-volume-${Date.now() % 100_000}`;

  // Managed storage is the default source. To register an existing claim on
  // one of your runners instead, pass
  //   { source: { pvc: { runnerId: "[RUNNER-ID]", namespace: "ml", claimName: "data" } } }
  // and pin sandboxes to that runner with `runnerIds: ["[RUNNER-ID]"]`.
  await client.createVolume(volumeId, { description: "example shared data" });
  const volume = await client.waitUntilVolumeReady(volumeId);
  console.log(`Volume ${volume.volumeId} is ${volume.state} (${volume.locality})`);

  const runOptions = {
    maxLifetimeSeconds: 600,
    tags: ["example", "example-volumes"],
    volumes: [{ name: "data", volumeId, mountPath: MOUNT_PATH }],
  };

  try {
    await client.withSandbox(
      ["sleep", "infinity"],
      async (writer) => {
        await writer.files.write(`${MOUNT_PATH}/notes.txt`, "written by the first sandbox\n");
        await writer.commands.run(["sh", "-c", `seq 1 100 > ${MOUNT_PATH}/numbers.txt`]);

        await client.withSandbox(
          ["sleep", "infinity"],
          async (reader) => {
            const attached = await client.getVolume(volumeId);
            console.log(`Attached sandboxes: ${attached.attachedSandboxCount}`);
            console.log(`Reader sees: ${await reader.files.readText(`${MOUNT_PATH}/notes.txt`)}`);
            const tail = await reader.commands.run([
              "tail",
              "-n",
              "1",
              `${MOUNT_PATH}/numbers.txt`,
            ]);
            console.log(`Last number: ${tail.stdout.trim()}`);
          },
          runOptions,
        );
      },
      runOptions,
    );
  } finally {
    await deleteVolumeWhenReleased(client, volumeId);
  }
}

/** Issued storage credentials outlive the sandboxes; until they expire, delete is refused. */
async function deleteVolumeWhenReleased(
  client: ReturnType<typeof createSandboxClientFromEnv>,
  volumeId: string,
): Promise<void> {
  try {
    await client.deleteVolume(volumeId, { missingOk: true });
    console.log(`Deleted ${volumeId}`);
  } catch (error) {
    if (!(error instanceof CWSandboxVolumeInUseError)) {
      throw error;
    }
    console.log(`${volumeId} is still in use; run the delete again later.`);
  }
}

await main();
