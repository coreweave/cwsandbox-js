// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError, type RpcOptions } from "@protobuf-ts/runtime-rpc";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CWSandboxTransportError, CWSandboxUnavailableError } from "../../errors.js";
import { CWSANDBOX_INVALID_REQUEST } from "../../internal/error-info.js";
import { ResourceScope } from "./generated/coreweave/sandbox/v1/resource_scope.js";
import {
  Sandbox as ProtoSandbox,
  ScratchVolume,
  State,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import { GrpcSandboxTransport } from "./grpc-transport.js";
import { statusDetailsMeta } from "./test/status-details.js";

afterEach(() => {
  vi.restoreAllMocks();
});

type Unary = (request: unknown, options?: RpcOptions) => { response: Promise<unknown> };

function transportWith(client: Record<string, Unary>): GrpcSandboxTransport {
  const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
  Object.defineProperty(transport, "client", { value: client });
  return transport;
}

describe("GrpcSandboxTransport snapshot stop", () => {
  it("sends the snapshot fields once and returns the snapshot IDs", async () => {
    const deleteSandbox = vi.fn<Unary>(() => ({
      response: Promise.resolve({ fileSystemSnapshotIds: ["fss-1", "fss-2"] }),
    }));
    const transport = transportWith({ deleteSandbox });

    const outcome = await transport.stop({
      allowMissing: true,
      gracefulShutdownSeconds: 30,
      requestId: "stop-1",
      sandboxId: "sbx",
      snapshotScope: "user",
      snapshotVolumes: ["workspace", "cache"],
      timeoutMs: 665_000,
    });

    expect(outcome).toEqual({ fileSystemSnapshotIds: ["fss-1", "fss-2"] });
    expect(deleteSandbox).toHaveBeenCalledTimes(1);
    expect(deleteSandbox.mock.calls[0]?.[0]).toEqual({
      allowMissing: true,
      gracePeriodSeconds: 30,
      requestId: "stop-1",
      sandboxId: "sbx",
      snapshotScope: ResourceScope.USER,
      snapshotVolumes: ["workspace", "cache"],
    });
    expect(deleteSandbox.mock.calls[0]?.[1]).toMatchObject({ timeout: 665_000 });
  });

  it("does not retry a hinted UNAVAILABLE, which a plain stop would", async () => {
    const hinted = new RpcError(
      "unavailable",
      "UNAVAILABLE",
      statusDetailsMeta({
        errorInfos: [{ reason: "CWSANDBOX_RUNNER_UNAVAILABLE" }],
        retryInfos: [{ retrySeconds: 0, retryNanos: 1_000_000 }],
      }),
    );
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const deleteSandbox = vi.fn<Unary>(() => ({ response: Promise.reject(hinted) }));
    const transport = transportWith({ deleteSandbox });

    await expect(
      transport.stop({ sandboxId: "sbx", snapshotVolumes: ["workspace"] }),
    ).rejects.toBeInstanceOf(CWSandboxUnavailableError);
    expect(deleteSandbox).toHaveBeenCalledTimes(1);

    await expect(transport.stop({ sandboxId: "sbx" })).rejects.toBeInstanceOf(
      CWSandboxUnavailableError,
    );
    expect(deleteSandbox).toHaveBeenCalledTimes(4);
  });

  it("maps the server's refusal with its reason", async () => {
    const refusal = new RpcError(
      "sandbox is already terminating",
      "FAILED_PRECONDITION",
      statusDetailsMeta({ errorInfos: [{ reason: CWSANDBOX_INVALID_REQUEST }] }),
    );
    const transport = transportWith({
      deleteSandbox: () => ({ response: Promise.reject(refusal) }),
    });

    const error = await transport
      .stop({ sandboxId: "sbx", snapshotVolumes: ["workspace"] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).toMatchObject({ domain: "cwsandbox.com", reason: CWSANDBOX_INVALID_REQUEST });
  });
});

describe("GrpcSandboxTransport scratch volume names", () => {
  const sandbox = ProtoSandbox.create({
    sandboxId: "sbx",
    spec: {
      volumes: [
        { name: "workspace", source: { oneofKind: "scratch", scratch: ScratchVolume.create() } },
        { name: "datasets", source: { oneofKind: "volumeId", volumeId: "team-data" } },
        { name: "default", source: { oneofKind: undefined } },
      ],
    },
    status: { state: State.RUNNING },
  });

  it("returns scratch names in spec order only when asked", async () => {
    const transport = transportWith({
      getSandbox: () => ({ response: Promise.resolve(sandbox) }),
    });

    const asked = await transport.get({ includeScratchVolumeNames: true, sandboxId: "sbx" });
    const plain = await transport.get({ sandboxId: "sbx" });

    expect(asked.scratchVolumeNames).toEqual(["workspace", "default"]);
    expect(plain).not.toHaveProperty("scratchVolumeNames");
  });
});
