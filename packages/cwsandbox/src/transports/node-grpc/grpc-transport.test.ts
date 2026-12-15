// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError, type RpcOptions } from "@protobuf-ts/runtime-rpc";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CWSandboxNotFoundError,
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxUnavailableError,
} from "../../errors.js";
import { CWSANDBOX_RUNNER_SHARD_RETIRING } from "../../internal/error-info.js";
import type { DirectDataPlaneLease } from "./direct-data-plane.js";
import { ResourceScope } from "./generated/coreweave/sandbox/v1/resource_scope.js";
import {
  ExecResponse,
  GetSandboxBuildLogsResponse,
  FileSystemSnapshot,
  ListFileSystemSnapshotsResponse,
  PurgeSandboxesResponse,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import { GrpcSandboxTransport } from "./grpc-transport.js";
import { statusDetailsMeta } from "./test/status-details.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function retiring(): RpcError {
  return new RpcError(
    "retiring",
    "UNAVAILABLE",
    statusDetailsMeta({ errorInfos: [{ reason: CWSANDBOX_RUNNER_SHARD_RETIRING }] }),
  );
}

type Exec = (timeoutMs: number | undefined) => { readonly ms: number; readonly error?: Error };

/**
 * A transport on a fake clock whose direct leases run `execs` in order. Each
 * exec gets the RPC timeout and returns how long it takes and its outcome. A
 * `{ leaseError }` entry makes that lease wait use its whole timeout and fail.
 */
function retiringTransport(
  leaseWaitMs: number,
  ...execs: (Exec | { readonly leaseError: Error })[]
) {
  let clock = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
  const acquireTimeouts: (number | undefined)[] = [];
  const execTimeouts: (number | undefined)[] = [];
  let execStart: number | undefined;
  const acquire = vi
    .spyOn(transport.directDataPlane, "acquire")
    .mockImplementation(async (options) => {
      acquireTimeouts.push(options.timeoutMs);
      clock += leaseWaitMs;
      const run = execs.shift();
      if (run === undefined) {
        throw new Error("unexpected extra lease");
      }
      if (typeof run !== "function") {
        clock += options.timeoutMs ?? 0;
        throw run.leaseError;
      }
      const exec = (_request: unknown, rpcOptions: RpcOptions) => {
        const timeoutMs = rpcOptions.timeout as number | undefined;
        execTimeouts.push(timeoutMs);
        execStart ??= clock;
        const outcome = run(timeoutMs);
        clock += outcome.ms;
        return {
          response:
            outcome.error === undefined
              ? Promise.resolve(ExecResponse.create({ exitCode: 0 }))
              : Promise.reject(outcome.error),
        };
      };
      return {
        client: { exec },
        discard: async () => undefined,
        release: async () => undefined,
      } as unknown as DirectDataPlaneLease;
    });
  return {
    acquire,
    acquireTimeouts,
    elapsedSinceFirstExec: () => clock - (execStart ?? clock),
    execTimeouts,
    transport,
  };
}

describe("exec retry on a retiring runner shard", () => {
  it("gives the retry only the remaining timeout", async () => {
    const t = retiringTransport(
      1_000,
      () => ({ error: retiring(), ms: 4_000 }),
      // Worst case: the retried call runs until its deadline.
      (timeoutMs) => ({ ms: timeoutMs ?? 0 }),
    );

    await expect(
      t.transport.exec({ command: ["true"], sandboxId: "sbx", timeoutMs: 10_000 }),
    ).resolves.toMatchObject({ exitCode: 0 });

    expect(t.acquireTimeouts).toEqual([10_000, 6_000]);
    expect(t.execTimeouts).toEqual([10_000, 5_000]);
    expect(t.elapsedSinceFirstExec()).toBeLessThanOrEqual(10_000);
  });

  it("does not retry once the timeout is spent", async () => {
    const t = retiringTransport(0, () => ({ error: retiring(), ms: 10_000 }));

    const error = await t.transport
      .exec({ command: ["true"], sandboxId: "sbx", timeoutMs: 10_000 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxTimeoutError);
    expect(error).toMatchObject({
      cause: { reason: CWSANDBOX_RUNNER_SHARD_RETIRING },
      operation: "Exec command",
      sandboxId: "sbx",
    });
    expect(t.acquire).toHaveBeenCalledTimes(1);
  });

  it("throws a timeout when the retry's lease wait uses up the remaining time", async () => {
    const leaseError = new CWSandboxUnavailableError("Direct data-plane access is unavailable.");
    const t = retiringTransport(0, () => ({ error: retiring(), ms: 9_600 }), { leaseError });

    const error = await t.transport
      .exec({ command: ["true"], sandboxId: "sbx", timeoutMs: 10_000 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxTimeoutError);
    expect(error).toMatchObject({ cause: leaseError, operation: "Exec command", sandboxId: "sbx" });
    expect(t.acquireTimeouts).toEqual([10_000, 400]);
  });

  it("gives the retry a near-zero timeout when almost nothing is left", async () => {
    const t = retiringTransport(
      1,
      () => ({ error: retiring(), ms: 9_998 }),
      (timeoutMs) => ({
        error: new RpcError("deadline", "DEADLINE_EXCEEDED"),
        ms: timeoutMs ?? 0,
      }),
    );

    await expect(
      t.transport.exec({ command: ["true"], sandboxId: "sbx", timeoutMs: 10_000 }),
    ).rejects.toBeInstanceOf(CWSandboxTimeoutError);

    expect(t.acquireTimeouts).toEqual([10_000, 2]);
    expect(t.execTimeouts).toEqual([10_000, 1]);
    expect(t.elapsedSinceFirstExec()).toBeLessThanOrEqual(10_000);
  });

  it("rethrows a non-retiring error after the deadline unchanged", async () => {
    const t = retiringTransport(0, () => ({
      error: new RpcError("down", "UNAVAILABLE"),
      ms: 10_001,
    }));

    const error = await t.transport
      .exec({ command: ["true"], sandboxId: "sbx", timeoutMs: 10_000 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxUnavailableError);
    expect(error).not.toBeInstanceOf(CWSandboxTimeoutError);
    expect(t.acquire).toHaveBeenCalledTimes(1);
  });

  it("retries without a deadline when no timeout is set", async () => {
    const t = retiringTransport(
      0,
      () => ({ error: retiring(), ms: 60_000 }),
      () => ({ ms: 0 }),
    );

    await expect(t.transport.exec({ command: ["true"], sandboxId: "sbx" })).resolves.toMatchObject({
      exitCode: 0,
    });

    expect(t.acquireTimeouts).toEqual([undefined, undefined]);
    expect(t.execTimeouts).toEqual([undefined, undefined]);
  });
});

describe("createFileSystemSnapshot request", () => {
  it("sends user scope and returns the server's scope and creator", async () => {
    const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    const create = vi
      .spyOn(transport.clients.client, "createFileSystemSnapshot")
      .mockImplementation(
        () =>
          ({
            response: Promise.resolve(
              FileSystemSnapshot.create({
                fileSystemSnapshotId: "snap-1",
                scope: ResourceScope.USER,
                createUserId: "u-1",
              }),
            ),
          }) as unknown as ReturnType<typeof transport.clients.client.createFileSystemSnapshot>,
      );
    const snapshot = await transport.createFileSystemSnapshot({
      requestId: "req-1",
      sandboxId: "sbx-1",
      scope: "user",
    });
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      scope: ResourceScope.USER,
      requestId: "req-1",
    });
    expect(snapshot).toMatchObject({ scope: "user", createUserId: "u-1" });
  });
});

describe("listFileSystemSnapshots request", () => {
  function spyOnList() {
    const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    const list = vi.spyOn(transport.clients.client, "listFileSystemSnapshots").mockImplementation(
      () =>
        ({
          response: Promise.resolve(ListFileSystemSnapshotsResponse.create()),
        }) as unknown as ReturnType<typeof transport.clients.client.listFileSystemSnapshots>,
    );
    return { list, transport };
  }

  it("sends sourceSandboxId and pageToken on the List RPC", async () => {
    const { list, transport } = spyOnList();

    await transport.listFileSystemSnapshots({
      scope: "tenant_org",
      pageToken: "page-2",
      sourceSandboxId: "sbx-1",
    });

    expect(list.mock.calls[0]?.[0]).toMatchObject({
      pageToken: "page-2",
      scope: ResourceScope.TENANT_ORG,
      sourceSandboxId: "sbx-1",
    });
  });

  it("leaves sourceSandboxId empty when no source filter is set", async () => {
    const { list, transport } = spyOnList();

    await transport.listFileSystemSnapshots({});

    expect(list.mock.calls[0]?.[0]).toMatchObject({
      pageToken: "",
      sourceSandboxId: "",
      scope: ResourceScope.UNSPECIFIED,
    });
  });
});

describe("purge request", () => {
  function spyOnPurge(response = PurgeSandboxesResponse.create()) {
    const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    const purge = vi.spyOn(transport.clients.client, "purgeSandboxes").mockImplementation(
      () =>
        ({
          response: Promise.resolve(response),
        }) as unknown as ReturnType<typeof transport.clients.client.purgeSandboxes>,
    );
    return { purge, transport };
  }

  it("sends tags and dryRun with no request ID", async () => {
    const { purge, transport } = spyOnPurge();

    await transport.purge({ dryRun: true, tags: ["team-a", "run-1"], timeoutMs: 500 });

    expect(purge.mock.calls[0]?.[0]).toEqual({
      dryRun: true,
      purgeAll: false,
      requestId: "",
      tags: ["team-a", "run-1"],
    });
    expect(purge.mock.calls[0]?.[1]).toEqual({ timeout: 500 });
  });

  it("sends purgeAll with no tags and no request ID", async () => {
    const { purge, transport } = spyOnPurge();

    await transport.purge({ purgeAll: true });

    expect(purge.mock.calls[0]?.[0]).toEqual({
      dryRun: false,
      purgeAll: true,
      requestId: "",
      tags: [],
    });
  });

  it("maps the response to a PurgeResult", async () => {
    const { transport } = spyOnPurge(
      PurgeSandboxesResponse.create({
        failedSandboxIds: ["sbx-1", "sbx-2"],
        purgeCount: 3,
        retryableFailedSandboxIds: ["sbx-2"],
      }),
    );

    await expect(transport.purge({ tags: ["team-a"] })).resolves.toEqual({
      failedSandboxIds: ["sbx-1", "sbx-2"],
      purgeCount: 3,
      retryableFailedSandboxIds: ["sbx-2"],
    });
  });

  it("does not retry a hinted UNAVAILABLE", async () => {
    const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    const hinted = new RpcError(
      "unavailable",
      "UNAVAILABLE",
      statusDetailsMeta({ retryInfos: [{ retryNanos: 1_000_000 }] }),
    );
    const purge = vi.spyOn(transport.clients.client, "purgeSandboxes").mockImplementation(
      () =>
        ({
          response: Promise.reject(hinted),
        }) as unknown as ReturnType<typeof transport.clients.client.purgeSandboxes>,
    );

    await expect(transport.purge({ tags: ["team-a"] })).rejects.toBeInstanceOf(
      CWSandboxUnavailableError,
    );
    expect(purge).toHaveBeenCalledTimes(1);
  });
});

describe("getBuildLogs request", () => {
  function spyOnGetBuildLogs(outcome: GetSandboxBuildLogsResponse | RpcError) {
    const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    const call = vi.spyOn(transport.clients.client, "getSandboxBuildLogs").mockImplementation(
      () =>
        ({
          response:
            outcome instanceof RpcError ? Promise.reject(outcome) : Promise.resolve(outcome),
        }) as unknown as ReturnType<typeof transport.clients.client.getSandboxBuildLogs>,
    );
    return { call, transport };
  }

  it("sends the sandbox ID and service and reads the link and expiry", async () => {
    const { call, transport } = spyOnGetBuildLogs(
      GetSandboxBuildLogsResponse.create({
        url: "https://storage.example.com/log?X-Amz-Signature=s",
        expireTime: { seconds: "1796040300", nanos: 250_000_000 },
      }),
    );

    const result = await transport.getBuildLogs({
      sandboxId: "sbx-1",
      service: "api",
      timeoutMs: 1_000,
    });

    expect(call.mock.calls[0]?.[0]).toEqual({ sandboxId: "sbx-1", service: "api" });
    expect(call.mock.calls[0]?.[1]).toMatchObject({ timeout: 1_000 });
    expect(result).toEqual({
      expireTime: new Date(1_796_040_300_250),
      url: "https://storage.example.com/log?X-Amz-Signature=s",
    });
  });

  it("omits expireTime when the server sends none", async () => {
    const { transport } = spyOnGetBuildLogs(
      GetSandboxBuildLogsResponse.create({ url: "https://storage.example.com/log" }),
    );

    const result = await transport.getBuildLogs({ sandboxId: "sbx-1", service: "api" });

    expect(result).toEqual({ url: "https://storage.example.com/log" });
  });

  it.each([
    {
      code: "NOT_FOUND",
      metadata: {},
      reason: "CWSANDBOX_BUILD_LOGS_NOT_FOUND",
      type: CWSandboxNotFoundError,
    },
    {
      code: "UNAVAILABLE",
      metadata: {},
      reason: "CWSANDBOX_BUILD_LOGS_PENDING",
      retryDelayMs: 5_000,
      type: CWSandboxUnavailableError,
    },
    {
      code: "FAILED_PRECONDITION",
      metadata: { archive_error: "archive_missing", capture_error: "capture_unavailable" },
      reason: "CWSANDBOX_BUILD_LOGS_UNAVAILABLE",
      type: CWSandboxTransportError,
    },
    {
      code: "FAILED_PRECONDITION",
      metadata: {},
      reason: "CWSANDBOX_BUILD_LOGS_EXPIRED",
      type: CWSandboxTransportError,
    },
    {
      code: "UNIMPLEMENTED",
      metadata: {},
      reason: "CWSANDBOX_NOT_IMPLEMENTED",
      type: CWSandboxTransportError,
    },
  ])("maps $reason to $type.name", async ({ code, metadata, reason, retryDelayMs, type }) => {
    const { call, transport } = spyOnGetBuildLogs(
      new RpcError(
        "boom",
        code,
        statusDetailsMeta({
          errorInfos: [{ metadata, reason }],
          ...(retryDelayMs === undefined
            ? {}
            : { retryInfos: [{ retrySeconds: retryDelayMs / 1000 }] }),
        }),
      ),
    );

    const error = await transport.getBuildLogs({ sandboxId: "sbx-1", service: "api" }).then(
      () => undefined,
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect((error as Error).constructor).toBe(type);
    expect(error).toMatchObject({
      metadata,
      operation: "Get build logs",
      reason,
      retryDelayMs,
      sandboxId: "sbx-1",
      transportCode: code,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });
});
