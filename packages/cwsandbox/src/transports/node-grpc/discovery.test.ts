// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError } from "@protobuf-ts/runtime-rpc";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CWSandboxNotFoundError } from "../../errors.js";
import { CWSANDBOX_RUNNER_NOT_FOUND } from "../../internal/error-info.js";
import {
  AvailableRunner,
  ListAvailableRunnersResponse,
  RunnerCapabilitySummary,
  RunnerResourceSummary,
  RunnerView,
} from "./generated/coreweave/sandbox/v1/discovery.js";
import { Visibility } from "./generated/coreweave/sandbox/v1/sandbox.js";
import { GrpcSandboxTransport } from "./grpc-transport.js";
import { toProtoListAvailableRunnersRequest, toSdkRunner } from "./mappers.js";
import { statusDetailsMeta } from "./test/status-details.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function runnerProto(overrides: Partial<AvailableRunner> = {}): AvailableRunner {
  return AvailableRunner.create({
    connectedAt: { nanos: 500_000_000, seconds: "1700000000" },
    healthy: true,
    isShared: false,
    organizationId: "org-1",
    runnerGroupId: "rg-1",
    runnerId: "runner-1",
    tags: ["gpu"],
    ...overrides,
  });
}

describe("runner mappers", () => {
  it("maps capabilities, resources, and visibilities", () => {
    const runner = toSdkRunner(
      runnerProto({
        capabilities: RunnerCapabilitySummary.create({
          availableStorageClasses: ["ssd"],
          maxCpuMillicores: "4000",
          maxGpuCount: "2",
          maxMemoryBytes: String(16 * 1024 ** 3),
          supportedArchitectures: ["amd64"],
          supportedGpuTypes: ["A100"],
          supportedServiceVisibilities: [Visibility.PUBLIC, Visibility.PRIVATE, Visibility.CUSTOM],
          supportsPrivileged: true,
        }),
        resources: RunnerResourceSummary.create({
          availableCpuMillicores: "2000",
          availableGpuCount: "1",
          availableMemoryBytes: String(8 * 1024 ** 3),
          runningSandboxes: 3,
        }),
      }),
    );

    expect(runner).toEqual({
      availableStorageClasses: ["ssd"],
      connectedAt: new Date(1_700_000_000_500),
      healthy: true,
      isShared: false,
      maxCpuMillicores: 4000,
      maxGpuCount: 2,
      maxMemoryBytes: 16 * 1024 ** 3,
      organizationId: "org-1",
      resources: {
        availableCpuMillicores: 2000,
        availableGpuCount: 1,
        availableMemoryBytes: 8 * 1024 ** 3,
        runningSandboxes: 3,
      },
      runnerGroupId: "rg-1",
      runnerId: "runner-1",
      supportedArchitectures: ["amd64"],
      supportedGpuTypes: ["A100"],
      supportedServiceVisibilities: ["public", "private", "custom"],
      supportsPrivileged: true,
      tags: ["gpu"],
    });
  });

  it("reads absent capabilities as zero and omits absent resources", () => {
    const runner = toSdkRunner(
      AvailableRunner.create({ isShared: true, organizationId: "org-1", runnerId: "runner-1" }),
    );

    expect(runner).toMatchObject({
      availableStorageClasses: [],
      isShared: true,
      maxCpuMillicores: 0,
      maxGpuCount: 0,
      maxMemoryBytes: 0,
      supportedServiceVisibilities: [],
      supportsPrivileged: false,
    });
    expect(runner).not.toHaveProperty("resources");
    expect(runner).not.toHaveProperty("connectedAt");
    expect(runner).not.toHaveProperty("runnerGroupId");
  });

  it("drops unspecified and unknown visibilities", () => {
    const runner = toSdkRunner(
      runnerProto({
        capabilities: RunnerCapabilitySummary.create({
          supportedServiceVisibilities: [
            Visibility.UNSPECIFIED,
            99 as Visibility,
            Visibility.PUBLIC,
          ],
        }),
      }),
    );

    expect(runner.supportedServiceVisibilities).toEqual(["public"]);
  });

  it("builds the list request with the full view only when resources are wanted", () => {
    expect(
      toProtoListAvailableRunnersRequest({
        architecture: "arm64",
        gpuType: "A100",
        healthyOnly: true,
        includeResources: true,
        pageToken: "page-2",
        runnerGroupId: "rg-1",
        serviceVisibility: "private",
      }),
    ).toEqual({
      architecture: "arm64",
      gpuType: "A100",
      healthyOnly: true,
      pageSize: 100,
      pageToken: "page-2",
      runnerGroupId: "rg-1",
      serviceVisibility: Visibility.PRIVATE,
      view: RunnerView.FULL,
    });
    expect(toProtoListAvailableRunnersRequest({})).toMatchObject({
      serviceVisibility: Visibility.UNSPECIFIED,
      view: RunnerView.BASIC,
    });
  });
});

describe("GrpcSandboxTransport discovery", () => {
  function transport() {
    return new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
  }

  it("lists runners and returns the next page token", async () => {
    const grpc = transport();
    const list = vi.spyOn(grpc.clients.discoveryClient, "listAvailableRunners").mockImplementation(
      () =>
        ({
          response: Promise.resolve(
            ListAvailableRunnersResponse.create({
              nextPageToken: "next",
              runners: [runnerProto()],
            }),
          ),
        }) as unknown as ReturnType<typeof grpc.clients.discoveryClient.listAvailableRunners>,
    );

    const page = await grpc.listRunners({ healthyOnly: true, timeoutMs: 99 });

    expect(list.mock.calls[0]?.[0]).toMatchObject({ healthyOnly: true, view: RunnerView.BASIC });
    expect(list.mock.calls[0]?.[1]).toMatchObject({ timeout: 99 });
    expect(page.nextPageToken).toBe("next");
    expect(page.runners.map((runner) => runner.runnerId)).toEqual(["runner-1"]);
  });

  it("gets a runner with the full view and maps not-found", async () => {
    const grpc = transport();
    const get = vi.spyOn(grpc.clients.discoveryClient, "getAvailableRunner").mockImplementation(
      () =>
        ({
          response: Promise.reject(
            new RpcError(
              "gone",
              "NOT_FOUND",
              statusDetailsMeta({ errorInfos: [{ reason: CWSANDBOX_RUNNER_NOT_FOUND }] }),
            ),
          ),
        }) as unknown as ReturnType<typeof grpc.clients.discoveryClient.getAvailableRunner>,
    );

    const error = await grpc
      .getRunner({ organizationId: "org-1", runnerId: "missing" })
      .catch((caught: unknown) => caught);

    expect(get.mock.calls[0]?.[0]).toEqual({
      organizationId: "org-1",
      runnerId: "missing",
      view: RunnerView.FULL,
    });
    expect(error).toBeInstanceOf(CWSandboxNotFoundError);
    expect(error).toMatchObject({ operation: "Get runner", reason: CWSANDBOX_RUNNER_NOT_FOUND });
  });
});
