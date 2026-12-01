// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import {
  CWSandboxNotFoundError,
  CWSandboxTransportError,
  CWSandboxUnavailableError,
  CWSandboxValidationError,
} from "../errors.js";
import type { RunnerInfo } from "../public/discovery.js";
import { createFakeRunner, createFakeTransport } from "../test/helpers.js";
import type { SandboxTransport } from "../transport.js";
import type {
  GetRunnerRequest,
  ListRunnersRequest,
  ListRunnersResult,
} from "../transport/types.js";
import { getRunnerRecord, listRunnerRecords } from "./discovery.js";

function pagedTransport(...pages: (ListRunnersResult | Error)[]): {
  readonly requests: ListRunnersRequest[];
  readonly transport: SandboxTransport;
} {
  const requests: ListRunnersRequest[] = [];
  return {
    requests,
    transport: {
      ...createFakeTransport(),
      async listRunners(request) {
        requests.push(request);
        const page = pages.shift();
        if (page === undefined) {
          throw new Error("unexpected extra page");
        }
        if (page instanceof Error) {
          throw page;
        }
        return page;
      },
    },
  };
}

function withResources(runnerId: string, cpu: number, memory: number, gpus: number): RunnerInfo {
  return createFakeRunner(runnerId, {
    resources: {
      availableCpuMillicores: cpu,
      availableGpuCount: gpus,
      availableMemoryBytes: memory,
      runningSandboxes: 0,
    },
  });
}

describe("listRunnerRecords", () => {
  it("collects every page and forwards the filters on each", async () => {
    const { requests, transport } = pagedTransport(
      { nextPageToken: "p2", runners: [createFakeRunner("a")] },
      { runners: [createFakeRunner("b")] },
    );

    const runners = await listRunnerRecords(transport, {
      architecture: "amd64",
      runnerGroupId: "rg-1",
    });

    expect(runners.map((runner) => runner.runnerId)).toEqual(["a", "b"]);
    expect(requests.map((request) => request.pageToken)).toEqual([undefined, "p2"]);
    for (const request of requests) {
      expect(request).toMatchObject({
        architecture: "amd64",
        includeResources: false,
        runnerGroupId: "rg-1",
      });
    }
  });

  it("asks for resources and filters capacity client-side", async () => {
    const { requests, transport } = pagedTransport({
      runners: [
        withResources("fits", 2_000, 8 * 1024 ** 3, 1),
        withResources("low-cpu", 500, 8 * 1024 ** 3, 1),
        withResources("low-memory", 2_000, 1024, 1),
        withResources("no-gpu", 2_000, 8 * 1024 ** 3, 0),
        createFakeRunner("shared", { isShared: true }),
      ],
    });

    const runners = await listRunnerRecords(transport, {
      minAvailableCpuMillicores: 1_000,
      minAvailableGpuCount: 1,
      minAvailableMemoryBytes: 1024 ** 3,
    });

    expect(requests[0]?.includeResources).toBe(true);
    expect(runners.map((runner) => runner.runnerId)).toEqual(["fits"]);
  });

  it("keeps runners without resources when no capacity filter is set", async () => {
    const { transport } = pagedTransport({ runners: [createFakeRunner("shared")] });

    const runners = await listRunnerRecords(transport, { includeResources: true });

    expect(runners.map((runner) => runner.runnerId)).toEqual(["shared"]);
  });

  it("retries a transient page failure", async () => {
    const { requests, transport } = pagedTransport(new CWSandboxUnavailableError("down"), {
      runners: [createFakeRunner("a")],
    });

    const runners = await listRunnerRecords(transport);

    expect(runners).toHaveLength(1);
    expect(requests).toHaveLength(2);
  });

  it("fails on a repeated page token", async () => {
    const { transport } = pagedTransport(
      { nextPageToken: "same", runners: [] },
      { nextPageToken: "same", runners: [] },
    );

    await expect(listRunnerRecords(transport)).rejects.toThrow(CWSandboxTransportError);
  });

  it.each([
    [{ serviceVisibility: "internal" }, /serviceVisibility/],
    [{ minAvailableGpuCount: -1 }, /minAvailableGpuCount/],
    [{ minAvailableCpuMillicores: 1.5 }, /minAvailableCpuMillicores/],
    [{ gpuType: " " }, /gpuType/],
    [{ healthyOnly: "yes" }, /healthyOnly/],
  ])("rejects invalid options %j", async (options, message) => {
    const { requests, transport } = pagedTransport();

    await expect(listRunnerRecords(transport, options as never)).rejects.toThrow(message);
    expect(requests).toEqual([]);
  });
});

describe("getRunnerRecord", () => {
  function recording(error?: Error): {
    readonly requests: GetRunnerRequest[];
    readonly transport: SandboxTransport;
  } {
    const requests: GetRunnerRequest[] = [];
    const base = createFakeTransport();
    return {
      requests,
      transport: {
        ...base,
        async getRunner(request) {
          requests.push(request);
          if (error !== undefined) {
            throw error;
          }
          return base.getRunner(request);
        },
      },
    };
  }

  it("sends the runner and organization IDs", async () => {
    const { requests, transport } = recording();

    const runner = await getRunnerRecord(transport, "runner-1", { organizationId: "org-9" });

    expect(runner).toMatchObject({ organizationId: "org-9", runnerId: "runner-1" });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ organizationId: "org-9", runnerId: "runner-1" });
  });

  it("does not retry not-found", async () => {
    const { requests, transport } = recording(new CWSandboxNotFoundError("gone"));

    await expect(
      getRunnerRecord(transport, "missing", { organizationId: "org-1" }),
    ).rejects.toBeInstanceOf(CWSandboxNotFoundError);
    expect(requests).toHaveLength(1);
  });

  it.each([
    ["", { organizationId: "org-1" }, /runnerId/],
    ["runner-1", { organizationId: " " }, /organizationId/],
    ["runner-1", undefined, /organizationId/],
  ])("rejects missing IDs (%j, %j)", async (runnerId, options, message) => {
    const { requests, transport } = recording();

    const error = await getRunnerRecord(transport, runnerId, options as never).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(CWSandboxValidationError);
    expect((error as Error).message).toMatch(message);
    expect(requests).toEqual([]);
  });
});
