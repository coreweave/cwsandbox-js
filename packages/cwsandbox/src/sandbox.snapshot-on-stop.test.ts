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
 * to terminated. A snapshot stop answers `snapshot-1`. Stop RPCs throw
 * `stopErrors` in order, then `stopError` if set.
 */
function recording(
  options: {
    readonly scratchVolumeNames?: readonly string[];
    readonly snapshotStates?: ("creating" | "ready" | "failed")[];
    readonly statuses?: SandboxStatus[];
    readonly stopError?: Error;
    readonly stopErrors?: Error[];
  } = {},
): Recorded {
  const gets: GetSandboxRequest[] = [];
  const snapshotGets: string[] = [];
  const stops: StopSandboxRequest[] = [];
  const statuses = [...(options.statuses ?? ["running"])];
  const snapshotStates = [...(options.snapshotStates ?? ["ready"])];
  const stopErrors = [...(options.stopErrors ?? [])];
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
        const stopError = stopErrors.shift() ?? options.stopError;
        if (stopError !== undefined) {
          throw stopError;
        }
        stopped = true;
        return request.snapshotVolumes === undefined
          ? undefined
          : { fileSystemSnapshotIds: request.snapshotVolumes.map((_, i) => `snapshot-${i + 1}`) };
      },
    },
  };
}

function deadlineExceeded(): CWSandboxTransportError {
  return new CWSandboxTransportError("Stop sandbox failed: deadline exceeded", {
    transportCode: "DEADLINE_EXCEEDED",
  });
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
    [{ snapshotScope: "user" }, /snapshotScope requires snapshotOnStop/],
    [{ snapshotOnStop: true, snapshotScope: "users" }, /snapshotScope/],
    [{ snapshotOnStop: true, scope: "user" }, /Use snapshotScope/],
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
    expect((error as Error).message).toMatch(/plain stop\(\) already started/);
    expect(stops).toHaveLength(1);
    expect(stops[0]).not.toHaveProperty("snapshotVolumes");
  });

  it("joins a snapshot stop, and later snapshot stops resolve with the same ID", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await Promise.all([
      sandbox.stop({ snapshotOnStop: true }),
      sandbox.stop({ snapshotOnStop: true, snapshotScope: "tenant_org" }),
      sandbox.stop(),
    ]);
    await sandbox.stop({ snapshotOnStop: true });

    expect(stops).toHaveLength(1);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("uses the same getter-backed options to join and send a snapshot stop", async () => {
    class PrivateStop {
      get snapshotOnStop() {
        return true;
      }
      get snapshotScope() {
        return "user" as const;
      }
      get requestId() {
        return "private-stop";
      }
    }
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);
    await Promise.all([
      sandbox.stop(new PrivateStop()),
      sandbox.stop({ snapshotOnStop: true, snapshotScope: "user" }),
    ]);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      snapshotScope: "user",
      snapshotVolumes: ["workspace"],
      requestId: "private-stop",
    });
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("resolves options before deciding whether another stop can join", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);
    let privateStop: Promise<void> | undefined;
    const shared = sandbox.stop({
      snapshotOnStop: true,
      get signal() {
        privateStop ??= sandbox.stop({ snapshotOnStop: true, snapshotScope: "user" });
        return new AbortController().signal;
      },
    });
    await expect(shared).rejects.toBeInstanceOf(CWSandboxSnapshotOnStopConflictError);
    await privateStop;
    expect(stops).toHaveLength(1);
    expect(stops[0]?.snapshotScope).toBe("user");
  });

  it("uses a computed private scope for both the stop RPC and subsequent callers", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);
    const defaults = new Proxy(
      { snapshotOnStop: true },
      {
        get: (target, key) => (key === "snapshotScope" ? "user" : Reflect.get(target, key)),
      },
    );
    await sandbox.stop(defaults);
    expect(stops[0]?.snapshotScope).toBe("user");
    await expect(sandbox.stop({ snapshotOnStop: true })).rejects.toBeInstanceOf(
      CWSandboxSnapshotOnStopConflictError,
    );
  });

  it("rejects a different scope during and after a shared snapshot stop", async () => {
    const { stops, transport } = recording();
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);
    const first = sandbox.stop({ snapshotOnStop: true, snapshotScope: "user" });
    await expect(sandbox.stop({ snapshotOnStop: true })).rejects.toBeInstanceOf(
      CWSandboxSnapshotOnStopConflictError,
    );
    await first;
    await expect(
      sandbox.stop({ snapshotOnStop: true, snapshotScope: "tenant_org" }),
    ).rejects.toBeInstanceOf(CWSandboxSnapshotOnStopConflictError);
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ snapshotScope: "user", snapshotVolumes: ["workspace"] });
  });

  it("still lets a plain stop observe a terminating sandbox", async () => {
    const { stops, transport } = recording({ statuses: ["terminating", "completed"] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await expect(sandbox.stop()).resolves.toBeUndefined();
    expect(stops).toEqual([]);
  });
});

describe("stop() after a failed stop", () => {
  it("stops the sandbox with a plain stop() after a snapshot stop finds no scratch volumes", async () => {
    const { stops, transport } = recording({ scratchVolumeNames: [] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await expect(sandbox.stop({ snapshotOnStop: true })).rejects.toBeInstanceOf(
      CWSandboxSnapshotError,
    );
    await sandbox.stop();

    expect(stops).toHaveLength(1);
    expect(stops[0]).not.toHaveProperty("snapshotVolumes");
    expect(sandbox.status).toBe("terminated");
  });

  it("stops the sandbox after the server refuses a snapshot stop that several callers joined", async () => {
    const refusal = invalidRequest();
    const { stops, transport } = recording({ stopErrors: [refusal] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const results = await Promise.allSettled([
      sandbox.stop({ snapshotOnStop: true }),
      sandbox.stop({ snapshotOnStop: true }),
    ]);
    await sandbox.stop({ missingOk: true });

    expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(
      results.map((result) => (result as PromiseRejectedResult).reason as unknown),
    ).toMatchObject([{ cause: refusal }, { cause: refusal }]);
    expect(stops).toHaveLength(2);
    expect(stops[0]?.snapshotVolumes).toEqual(["workspace"]);
    expect(stops[1]).not.toHaveProperty("snapshotVolumes");
    expect(sandbox.status).toBe("terminated");
  });

  it("lets withSandbox clean up after the callback's snapshot stop was refused", async () => {
    const { stops, transport } = recording({ scratchVolumeNames: [] });

    const result = await createClient(transport).withSandbox(async (sandbox) => {
      await sandbox.stop({ snapshotOnStop: true }).catch(() => undefined);
      return "done";
    }, WITH_SCRATCH);

    expect(result).toBe("done");
    expect(stops).toHaveLength(1);
    expect(stops[0]).not.toHaveProperty("snapshotVolumes");
  });

  it("sends a snapshot stop again on the same handle after an ambiguous failure", async () => {
    const { stops, transport } = recording({ stopErrors: [deadlineExceeded()] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await expect(sandbox.stop({ requestId: "stop-1", snapshotOnStop: true })).rejects.toMatchObject(
      { transportCode: "DEADLINE_EXCEEDED" },
    );
    await sandbox.stop({ requestId: "stop-1", snapshotOnStop: true });

    expect(stops.map((stop) => [stop.requestId, stop.snapshotVolumes])).toEqual([
      ["stop-1", ["workspace"]],
      ["stop-1", ["workspace"]],
    ]);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("allows a snapshot stop after a plain stop failed before the server accepted it", async () => {
    const { stops, transport } = recording({
      stopErrors: [new CWSandboxTransportError("unavailable", { transportCode: "UNAVAILABLE" })],
    });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    await expect(sandbox.stop()).rejects.toBeInstanceOf(CWSandboxTransportError);
    await sandbox.stop({ snapshotOnStop: true });

    expect(stops).toHaveLength(2);
    expect(stops[0]).not.toHaveProperty("snapshotVolumes");
    expect(stops[1]?.snapshotVolumes).toEqual(["workspace"]);
    expect(sandbox.fileSystemSnapshotId).toBe("snapshot-1");
  });

  it("keeps a failure that comes after the server accepted the stop", async () => {
    const { stops, transport } = recording({ snapshotStates: ["failed"] });
    const sandbox = await createClient(transport).run(["sleep"], WITH_SCRATCH);

    const first = await sandbox.stop({ snapshotOnStop: true }).catch((caught: unknown) => caught);
    const second = await sandbox.stop().catch((caught: unknown) => caught);

    expect(first).toBeInstanceOf(CWSandboxSnapshotError);
    expect(second).toBe(first);
    expect(stops).toHaveLength(1);
  });
});
