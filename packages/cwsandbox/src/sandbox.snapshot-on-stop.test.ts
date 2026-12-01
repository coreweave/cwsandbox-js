// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import {
  CWSandboxNotFoundError,
  CWSandboxSnapshotError,
  CWSandboxSnapshotOnStopConflictError,
  CWSandboxTransportError,
  CWSandboxValidationError,
  isSnapshotError,
} from "./errors.js";
import { CWSANDBOX_INVALID_REQUEST } from "./internal/error-info.js";
import type { SandboxRunOptions, SandboxStatus } from "./public/sandbox.js";
import { createClient, createFakeSnapshot, createFakeTransport } from "./test/helpers.js";
import type { SandboxTransport } from "./transport.js";
import type { GetSandboxRequest, StopSandboxRequest } from "./transport/types.js";

const WITH_SCRATCH: SandboxRunOptions = {
  fileSystemSnapshot: { mountPath: "/workspace" },
  waitUntilRunning: false,
};

interface Recorded {
  readonly gets: GetSandboxRequest[];
  readonly snapshotGets: string[];
  readonly stops: StopSandboxRequest[];
  readonly transport: SandboxTransport;
}

/**
 * Status checks return `statuses` in order, then the stop flips the sandbox
 * to terminated. A snapshot stop answers `snapshot-1` unless `stopError` is
 * set.
 */
function recording(
  options: {
    readonly scratchVolumeNames?: readonly string[];
    readonly snapshotStates?: ("creating" | "ready" | "failed")[];
    readonly statuses?: SandboxStatus[];
    readonly stopError?: Error;
  } = {},
): Recorded {
  const gets: GetSandboxRequest[] = [];
  const snapshotGets: string[] = [];
  const stops: StopSandboxRequest[] = [];
  const statuses = [...(options.statuses ?? ["running"])];
  const snapshotStates = [...(options.snapshotStates ?? ["ready"])];
  let stopped = false;
  return {
    gets,
    snapshotGets,
    stops,
    transport: {
      ...createFakeTransport(),
      async get(request) {
        gets.push(request);
        const status: SandboxStatus = stopped ? "terminated" : (statuses.shift() ?? "running");
        return {
          sandboxId: request.sandboxId,
          status,
          ...(request.includeScratchVolumeNames === true && options.scratchVolumeNames !== undefined
            ? { scratchVolumeNames: options.scratchVolumeNames }
            : {}),
        };
      },
      async getFileSystemSnapshot(request) {
        snapshotGets.push(request.snapshotId);
        return createFakeSnapshot(request.snapshotId, {
          state: snapshotStates.shift() ?? "ready",
          trigger: "on_delete",
        });
      },
      async stop(request) {
        stops.push(request);
        if (options.stopError !== undefined) {
          throw options.stopError;
        }
        stopped = true;
        return request.snapshotVolumes === undefined
          ? undefined
          : { fileSystemSnapshotIds: request.snapshotVolumes.map((_, i) => `snapshot-${i + 1}`) };
      },
    },
  };
}

function invalidRequest(): CWSandboxTransportError {
  return new CWSandboxTransportError("Stop sandbox failed: already terminating", {
    domain: "cwsandbox.com",
    reason: CWSANDBOX_INVALID_REQUEST,
    transportCode: "FAILED_PRECONDITION",
  });
}

describe("stop({ snapshotOnStop: true })", () => {
  it("snapshots the scratch volumes, waits for the snapshot, and keeps its ID", async () => {
    const { snapshotGets, stops, transport } = recording({ snapshotStates: ["creating", "ready"] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await sandbox.stop({ gracefulShutdownSeconds: 30, requestId: "stop-1", snapshotOnStop: true });

    expect(stops).toEqual([
      {
        gracefulShutdownSeconds: 30,
        requestId: "stop-1",
        sandboxId: "sandbox-for-sleep",
        snapshotVolumes: ["workspace"],
        timeoutMs: 600_000 + 30_000 + 35_000,
      },
    ]);
    expect(snapshotGets).toEqual(["snapshot-1", "snapshot-1"]);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
    expect(sandbox.status).toBe("terminated");
  });

  it("budgets no grace when the grace period is zero", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await sandbox.stop({ gracefulShutdownSeconds: 0, snapshotOnStop: true });

    expect(stops[0]).toMatchObject({ gracefulShutdownSeconds: 0, timeoutMs: 635_000 });
    expect(stops[0]).not.toHaveProperty("requestId");
  });

  it("uses the scratch volume names from the status check over create-time names", async () => {
    const { gets, stops, transport } = recording({ scratchVolumeNames: ["data", "cache"] });
    const sandbox = await createClient(transport).fromId("sandbox-adopted");

    await sandbox.stop({ snapshotOnStop: true });

    expect(gets.at(-2)).toMatchObject({ includeScratchVolumeNames: true });
    expect(stops[0]?.snapshotVolumes).toEqual(["data", "cache"]);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("does not ask for scratch volume names on a plain stop", async () => {
    const { gets, stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await sandbox.stop();

    expect(gets[0]).not.toHaveProperty("includeScratchVolumeNames");
    expect(stops[0]).not.toHaveProperty("snapshotVolumes");
    expect(sandbox.fileSystemSnapshotId).toBeUndefined();
  });

  it("skips the snapshot wait with waitForSnapshot: false", async () => {
    const { snapshotGets, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await sandbox.stop({ snapshotOnStop: true, waitForSnapshot: false });

    expect(snapshotGets).toEqual([]);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("sends allowMissing with missingOk", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await sandbox.stop({ missingOk: true, snapshotOnStop: true });

    expect(stops[0]).toMatchObject({ allowMissing: true, snapshotVolumes: ["workspace"] });
  });

  it("throws when the snapshot fails", async () => {
    const { transport } = recording({ snapshotStates: ["failed"] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const error = await sandbox.stop({ snapshotOnStop: true }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxSnapshotError);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("refuses a sandbox with no scratch volumes before any stop RPC", async () => {
    const { stops, transport } = recording({ scratchVolumeNames: [] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const error = await sandbox.stop({ snapshotOnStop: true }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxSnapshotError);
    expect((error as Error).message).toMatch(/no scratch volumes/);
    expect(stops).toEqual([]);
  });

  it("turns a server refusal into a conflict", async () => {
    const refusal = invalidRequest();
    const { transport } = recording({ stopError: refusal });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const error = await sandbox
      .stop({ missingOk: true, snapshotOnStop: true })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxSnapshotOnStopConflictError);
    expect(error).toBeInstanceOf(CWSandboxSnapshotError);
    expect(isSnapshotError(error)).toBe(true);
    expect(error).toMatchObject({ cause: refusal, reason: CWSANDBOX_INVALID_REQUEST });
    expect(sandbox.fileSystemSnapshotId).toBeUndefined();
  });

  it("does not let missingOk hide a missing sandbox", async () => {
    const transport: SandboxTransport = {
      ...createFakeTransport(),
      async get() {
        throw new CWSandboxNotFoundError("gone");
      },
    };
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await expect(sandbox.stop({ missingOk: true, snapshotOnStop: true })).rejects.toBeInstanceOf(
      CWSandboxSnapshotOnStopConflictError,
    );
  });

  it.each([
    [{ waitForSnapshot: true }, /require snapshotOnStop/],
    [{ requestId: "k" }, /require snapshotOnStop/],
    [{ requestId: " ", snapshotOnStop: true }, /requestId/],
    [{ snapshotOnStop: "yes" }, /snapshotOnStop/],
  ])("rejects %j", async (options, message) => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const error = await sandbox.stop(options as never).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxValidationError);
    expect((error as Error).message).toMatch(message);
    expect(stops).toEqual([]);
  });
});

describe("stop({ snapshotOnStop: true }) conflicts", () => {
  it.each([
    ["terminating", /already terminating/],
    ["completed", /already stopped/],
  ] as const)("refuses a sandbox last seen %s", async (status, message) => {
    const { stops, transport } = recording({ statuses: [status] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);
    await sandbox.inspect();

    const error = await sandbox.stop({ snapshotOnStop: true }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxSnapshotOnStopConflictError);
    expect((error as Error).message).toMatch(message);
    expect(stops).toEqual([]);
  });

  it("refuses to join a plain stop and leaves it running", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const plain = sandbox.stop();
    const error = await sandbox.stop({ snapshotOnStop: true }).catch((caught: unknown) => caught);
    await expect(plain).resolves.toBeUndefined();

    expect(error).toBeInstanceOf(CWSandboxSnapshotOnStopConflictError);
    expect((error as Error).message).toMatch(/plain stop\(\) already ran/);
    expect(stops).toHaveLength(1);
    expect(stops[0]).not.toHaveProperty("snapshotVolumes");
  });

  it("joins a snapshot stop, and later snapshot stops resolve with the same ID", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await Promise.all([
      sandbox.stop({ snapshotOnStop: true }),
      sandbox.stop({ snapshotOnStop: true }),
      sandbox.stop(),
    ]);
    await sandbox.stop({ snapshotOnStop: true });

    expect(stops).toHaveLength(1);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("still lets a plain stop observe a terminating sandbox", async () => {
    const { stops, transport } = recording({ statuses: ["terminating", "completed"] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await expect(sandbox.stop()).resolves.toBeUndefined();
    expect(stops).toEqual([]);
  });
});
