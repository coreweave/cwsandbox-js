// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError } from "@protobuf-ts/runtime-rpc";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CWSandboxAuthenticationError, CWSandboxUnavailableError } from "../../errors.js";
import { DirectChannelPool, DirectDataPlane } from "./direct-data-plane.js";
import type { SandboxServiceClient } from "./generated/coreweave/sandbox/v1/sandbox.client.js";
import {
  SandboxDataPermission,
  SandboxDataProtocol,
  SandboxDataTransport,
  type ConnectSandboxRequest,
  type SandboxConnection,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import type { SandboxDataPlaneServiceClient } from "./generated/coreweave/sandbox/v1/sandbox_data_plane.client.js";
import { Timestamp } from "./generated/google/protobuf/timestamp.js";

const directClient = {} as SandboxDataPlaneServiceClient;
type ConnectSandbox = (request: ConnectSandboxRequest) => {
  readonly response: Promise<SandboxConnection>;
};

describe("DirectDataPlane", () => {
  it("does not request credentials in gateway mode", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>();
    const direct = createDirect(connectSandbox);

    await expect(
      direct.acquire({
        dataPlaneMode: "gateway",
        permission: SandboxDataPermission.EXEC,
        sandboxId: "sandbox-a",
      }),
    ).resolves.toBeUndefined();
    expect(connectSandbox).not.toHaveBeenCalled();
  });

  it("issues permission-scoped credentials and returns a direct lease", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>((request) => ({
      response: Promise.resolve(connection(request.requestedPermissions)),
    }));
    const direct = createDirect(connectSandbox);

    const lease = await direct.acquire({
      dataPlaneMode: "direct",
      permission: SandboxDataPermission.EXEC,
      sandboxId: "sandbox-a",
    });

    expect(lease?.client).toBe(directClient);
    expect(connectSandbox).toHaveBeenCalledTimes(1);
    const request = connectSandbox.mock.calls[0]?.[0];
    expect(request?.sandboxId).toBe("sandbox-a");
    expect(request?.csrDer.byteLength).toBeGreaterThan(0);
    expect(request?.requestedPermissions).toEqual([SandboxDataPermission.EXEC]);
    await lease?.release();
  });

  it("uses separate certificates for separate permissions", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>((request) => ({
      response: Promise.resolve(connection(request.requestedPermissions)),
    }));
    const direct = createDirect(connectSandbox);

    const execLease = await direct.acquire({
      dataPlaneMode: "direct",
      permission: SandboxDataPermission.EXEC,
      sandboxId: "sandbox-a",
    });
    const readLease = await direct.acquire({
      dataPlaneMode: "direct",
      permission: SandboxDataPermission.READ_FILE,
      sandboxId: "sandbox-a",
    });

    expect(connectSandbox).toHaveBeenCalledTimes(2);
    expect(connectSandbox.mock.calls.map(([request]) => request.requestedPermissions)).toEqual([
      [SandboxDataPermission.EXEC],
      [SandboxDataPermission.READ_FILE],
    ]);
    await execLease?.release();
    await readLease?.release();
  });

  it("shares concurrent credential issuance", async () => {
    let resolveResponse: ((response: SandboxConnection) => void) | undefined;
    const response = new Promise<SandboxConnection>((resolve) => {
      resolveResponse = resolve;
    });
    const connectSandbox = vi.fn<ConnectSandbox>(() => ({ response }));
    const direct = createDirect(connectSandbox);

    const first = direct.acquire({
      dataPlaneMode: "direct",
      permission: SandboxDataPermission.EXEC,
      sandboxId: "sandbox-a",
    });
    const second = direct.acquire({
      dataPlaneMode: "direct",
      permission: SandboxDataPermission.EXEC,
      sandboxId: "sandbox-a",
    });
    await vi.waitFor(() => expect(connectSandbox).toHaveBeenCalledTimes(1));
    resolveResponse?.(connection([SandboxDataPermission.EXEC]));

    const leases = await Promise.all([first, second]);
    expect(connectSandbox).toHaveBeenCalledTimes(1);
    await Promise.all(leases.map((lease) => lease?.release()));
  });

  it("falls back in auto mode and cools down after an unavailable endpoint", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(() => ({
      response: Promise.reject(new RpcError("not enabled", "UNIMPLEMENTED")),
    }));
    const direct = createDirect(connectSandbox);
    const request = {
      dataPlaneMode: "auto" as const,
      permission: SandboxDataPermission.EXEC,
      sandboxId: "sandbox-a",
    };

    await expect(direct.acquire(request)).resolves.toBeUndefined();
    await expect(direct.acquire(request)).resolves.toBeUndefined();
    expect(connectSandbox).toHaveBeenCalledTimes(1);
  });

  it("does not hide authentication failures in auto mode", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(() => ({
      response: Promise.reject(new RpcError("not allowed", "PERMISSION_DENIED")),
    }));
    const direct = createDirect(connectSandbox);

    await expect(
      direct.acquire({
        dataPlaneMode: "auto",
        permission: SandboxDataPermission.EXEC,
        sandboxId: "sandbox-a",
      }),
    ).rejects.toBeInstanceOf(CWSandboxAuthenticationError);
  });

  it("surfaces direct-only connection failures", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(() => ({
      response: Promise.resolve({
        ...connection([SandboxDataPermission.EXEC]),
        endpointUri: "http://runner.example.test",
      }),
    }));
    const direct = createDirect(connectSandbox);

    await expect(
      direct.acquire({
        dataPlaneMode: "direct",
        permission: SandboxDataPermission.EXEC,
        sandboxId: "sandbox-a",
      }),
    ).rejects.toBeInstanceOf(CWSandboxUnavailableError);
  });
});

describe("DirectDataPlane unsupported backoff", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("backs off exponentially from 30 seconds to 10 minutes after UNIMPLEMENTED", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(unimplemented);
    const direct = createDirect(connectSandbox);
    const attempt = async (atMs: number): Promise<number> => {
      vi.setSystemTime(atMs);
      await expect(direct.acquire(autoRequest("sandbox-a"))).resolves.toBeUndefined();
      return connectSandbox.mock.calls.length;
    };

    let now = 0;
    const cooldowns = [30_000, 60_000, 120_000, 240_000, 480_000, 600_000, 600_000];
    for (const [index, cooldownMs] of cooldowns.entries()) {
      expect(await attempt(now)).toBe(index + 1);
      expect(await attempt(now + cooldownMs - 1)).toBe(index + 1);
      now += cooldownMs;
    }
    expect(await attempt(now)).toBe(cooldowns.length + 1);
  });

  it("keeps cached credentials usable and resets the backoff on success", async () => {
    const connectSandbox = vi
      .fn<ConnectSandbox>()
      .mockImplementationOnce(unimplemented)
      .mockImplementationOnce(unimplemented)
      .mockImplementationOnce(issued)
      .mockImplementationOnce(unimplemented)
      .mockImplementationOnce(issued);
    const direct = createDirect(connectSandbox);
    const exec = autoRequest("sandbox-a", SandboxDataPermission.EXEC);
    const read = autoRequest("sandbox-a", SandboxDataPermission.READ_FILE);

    await expect(direct.acquire(exec)).resolves.toBeUndefined();
    vi.setSystemTime(30_000);
    await expect(direct.acquire(exec)).resolves.toBeUndefined();
    vi.setSystemTime(90_000);
    const execLease = await direct.acquire(exec);
    await expect(direct.acquire(read)).resolves.toBeUndefined();
    const cachedLease = await direct.acquire(exec);
    vi.setSystemTime(120_000);
    const readLease = await direct.acquire(read);

    expect(execLease?.client).toBe(directClient);
    expect(cachedLease?.client).toBe(directClient);
    expect(readLease?.client).toBe(directClient);
    expect(connectSandbox).toHaveBeenCalledTimes(5);
    await Promise.all([execLease, cachedLease, readLease].map((lease) => lease?.release()));
  });

  it("keeps a flat 30 second cooldown for other fallback errors", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(() => ({
      response: Promise.reject(new RpcError("runner busy", "UNAVAILABLE")),
    }));
    const direct = createDirect(connectSandbox);

    for (const [index, now] of [0, 30_000, 60_000, 90_000].entries()) {
      vi.setSystemTime(now);
      await expect(direct.acquire(autoRequest("sandbox-a"))).resolves.toBeUndefined();
      vi.setSystemTime(now + 29_999);
      await expect(direct.acquire(autoRequest("sandbox-a"))).resolves.toBeUndefined();
      expect(connectSandbox).toHaveBeenCalledTimes(index + 1);
    }
  });

  it("tracks the backoff per sandbox", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(unimplemented);
    const direct = createDirect(connectSandbox);

    await direct.acquire(autoRequest("sandbox-a"));
    vi.setSystemTime(30_000);
    await direct.acquire(autoRequest("sandbox-a"));
    await direct.acquire(autoRequest("sandbox-b"));
    vi.setSystemTime(60_000);
    await direct.acquire(autoRequest("sandbox-a"));
    await direct.acquire(autoRequest("sandbox-b"));

    expect(connectSandbox.mock.calls.map(([request]) => request.sandboxId)).toEqual([
      "sandbox-a",
      "sandbox-a",
      "sandbox-b",
      "sandbox-b",
    ]);
  });

  it("grows the backoff once for callers that share a request", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(unimplemented);
    const direct = createDirect(connectSandbox);

    await expect(
      Promise.all([
        direct.acquire(autoRequest("sandbox-a")),
        direct.acquire(autoRequest("sandbox-a")),
      ]),
    ).resolves.toEqual([undefined, undefined]);
    vi.setSystemTime(30_000);
    await direct.acquire(autoRequest("sandbox-a"));

    expect(connectSandbox).toHaveBeenCalledTimes(2);
  });

  it("still requests credentials in direct mode during the backoff", async () => {
    const connectSandbox = vi.fn<ConnectSandbox>(unimplemented);
    const direct = createDirect(connectSandbox);

    await direct.acquire(autoRequest("sandbox-a"));
    const error = await direct
      .acquire({ ...autoRequest("sandbox-a"), dataPlaneMode: "direct" })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxUnavailableError);
    expect(error).toHaveProperty(
      "message",
      expect.stringContaining("direct data-plane access is not supported"),
    );
    expect(connectSandbox).toHaveBeenCalledTimes(2);
  });
});

describe("DirectChannelPool", () => {
  it("bounds idle channels without evicting active streams", async () => {
    const closed: string[] = [];
    const pool = new DirectChannelPool(1, (bundle) => ({
      client: directClient,
      close: () => closed.push(bundle.cacheKey),
      ready: Promise.resolve(),
    }));
    const leaseA = await pool.acquire(bundle("a"), 100);
    const leaseB = await pool.acquire(bundle("b"), 100);
    await leaseB.release();
    const leaseC = await pool.acquire(bundle("c"), 100);
    await leaseC.release();

    expect(closed).toContain("b");
    expect(closed).not.toContain("a");

    await leaseA.release();
    expect(closed).toContain("c");
  });

  it("can discard a channel after its lease was released", async () => {
    const closed: string[] = [];
    const pool = new DirectChannelPool(64, (credential) => ({
      client: directClient,
      close: () => closed.push(credential.cacheKey),
      ready: Promise.resolve(),
    }));
    const lease = await pool.acquire(bundle("retiring"), 100);

    await lease.release();
    await lease.discard();

    expect(closed).toEqual(["retiring"]);
  });

  it("does not reuse a discarded channel while an old lease drains", async () => {
    const created: string[] = [];
    const closed: string[] = [];
    const pool = new DirectChannelPool(64, (credential) => {
      const generation = `${credential.cacheKey}-${created.length}`;
      created.push(generation);
      return {
        client: directClient,
        close: () => closed.push(generation),
        ready: Promise.resolve(),
      };
    });
    const stale = await pool.acquire(bundle("retiring"), 100);

    await stale.discard();
    const replacement = await pool.acquire(bundle("retiring"), 100);

    expect(created).toEqual(["retiring-0", "retiring-1"]);
    expect(closed).toEqual([]);
    await replacement.release();
    await stale.release();
    expect(closed).toEqual(["retiring-0"]);
  });
});

function createDirect(connectSandbox: ReturnType<typeof vi.fn<ConnectSandbox>>): DirectDataPlane {
  const controlClient = { connectSandbox } as unknown as SandboxServiceClient;
  const pool = new DirectChannelPool(64, () => ({
    client: directClient,
    close: () => undefined,
    ready: Promise.resolve(),
  }));
  return new DirectDataPlane(controlClient, pool);
}

function autoRequest(sandboxId: string, permission = SandboxDataPermission.EXEC) {
  return { dataPlaneMode: "auto" as const, permission, sandboxId };
}

function unimplemented(): ReturnType<ConnectSandbox> {
  return { response: Promise.reject(new RpcError("not enabled", "UNIMPLEMENTED")) };
}

function issued(request: ConnectSandboxRequest): ReturnType<ConnectSandbox> {
  return { response: Promise.resolve(connection(request.requestedPermissions)) };
}

function connection(grantedPermissions: SandboxDataPermission[]): SandboxConnection {
  return {
    clientCertificateChainPem: new TextEncoder().encode("certificate"),
    endpointId: "runner-a",
    endpointUri: "https://runner.example.test",
    expiresAt: Timestamp.create({ seconds: String(Math.floor(Date.now() / 1_000) + 3_600) }),
    grantedPermissions,
    protocol: SandboxDataProtocol.CONNECT_H2_V1,
    serverCaBundlePem: new Uint8Array(),
    transport: SandboxDataTransport.DIRECT_MTLS,
  };
}

function bundle(cacheKey: string) {
  return {
    cacheKey,
    certificateChain: Buffer.from("certificate"),
    expiresAtMs: Date.now() + 3_600_000,
    grantedPermissions: new Set([SandboxDataPermission.EXEC]),
    host: "runner.example.test",
    privateKey: Buffer.from("private-key"),
  };
}
