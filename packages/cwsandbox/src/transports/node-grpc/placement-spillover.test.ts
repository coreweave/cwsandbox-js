// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError, type RpcOptions } from "@protobuf-ts/runtime-rpc";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CWSandboxResourceExhaustedError,
  CWSandboxTransportError,
  CWSandboxValidationError,
} from "../../errors.js";
import type { SandboxRunOptions } from "../../public/sandbox.js";
import { createClient, createFakeTransport } from "../../test/helpers.js";
import type { SandboxTransport } from "../../transport.js";
import {
  type CreateSandboxRequest,
  Sandbox as ProtoSandbox,
  SandboxMode,
  State,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import { GrpcSandboxTransport } from "./grpc-transport.js";
import { statusDetailsMeta } from "./test/status-details.js";

const CAPACITY_EXHAUSTED = "CWSANDBOX_RUNNER_CAPACITY_EXHAUSTED";
const CONSTRAINT_UNSATISFIED = "CWSANDBOX_PLACEMENT_CONSTRAINT_UNSATISFIED";
const RESOURCE_CEILING = "CWSANDBOX_RESOURCE_CEILING_EXCEEDED";

function rejection(
  code: string,
  reason?: string,
  options: { readonly domain?: string; readonly retrySeconds?: number } = {},
): RpcError {
  return new RpcError(
    `${code} ${reason ?? ""}`,
    code,
    reason === undefined
      ? {}
      : statusDetailsMeta({
          errorInfos: [
            { reason, ...(options.domain === undefined ? {} : { domain: options.domain }) },
          ],
          ...(options.retrySeconds === undefined
            ? {}
            : { retryInfos: [{ retrySeconds: options.retrySeconds }] }),
        }),
  );
}

/** Each entry answers one CreateSandbox call; `elapsedMs` simulates RPC time. */
type Reply = RpcError | "ok" | { readonly elapsedMs: number; readonly reply: RpcError | "ok" };

function grpcClient(replies: readonly Reply[]) {
  const bodies: CreateSandboxRequest[] = [];
  const timeouts: RpcOptions["timeout"][] = [];
  const createSandbox = (body: CreateSandboxRequest, options: RpcOptions) => {
    bodies.push(body);
    timeouts.push(options.timeout);
    let reply = replies[bodies.length - 1] ?? "ok";
    if (typeof reply === "object" && "elapsedMs" in reply) {
      vi.advanceTimersByTime(reply.elapsedMs);
      reply = reply.reply;
    }
    return {
      response:
        reply === "ok"
          ? Promise.resolve(
              ProtoSandbox.create({ sandboxId: "placed", status: { state: State.PENDING } }),
            )
          : Promise.reject(reply),
    };
  };
  const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
  Object.defineProperty(transport, "client", { value: { createSandbox } });
  return { bodies, client: createClient(transport), timeouts };
}

function modes(bodies: readonly CreateSandboxRequest[]): SandboxMode[] {
  return bodies.map((body) => body.sandbox?.spec?.mode ?? SandboxMode.UNSPECIFIED);
}

const noWait = (options: SandboxRunOptions): SandboxRunOptions => ({
  waitUntilRunning: false,
  ...options,
});

describe("placement spillover eligibility", () => {
  it.each([
    ["RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED],
    ["RESOURCE_EXHAUSTED", "CWSANDBOX_PLACEMENT_REJECTED"],
    ["FAILED_PRECONDITION", CONSTRAINT_UNSATISFIED],
    ["FAILED_PRECONDITION", "CWSANDBOX_NO_SUITABLE_RUNNER"],
    ["RESOURCE_EXHAUSTED", "CWSANDBOX_RUNNER_OVERLOADED"],
    ["UNAVAILABLE", "CWSANDBOX_RUNNER_OVERLOADED"],
    ["UNAVAILABLE", "CWSANDBOX_RUNNER_UNAVAILABLE"],
    ["INVALID_ARGUMENT", RESOURCE_CEILING],
  ])("spills on %s %s", async (code, reason) => {
    const grpc = grpcClient([rejection(code, reason), "ok"]);

    const sandbox = await grpc.client.create(noWait({ placementSpillover: "cks_then_serverless" }));

    expect(sandbox.sandboxId).toBe("placed");
    expect(modes(grpc.bodies)).toEqual([SandboxMode.CKS, SandboxMode.SERVERLESS]);
  });

  it.each([
    ["RESOURCE_EXHAUSTED", undefined, undefined],
    ["UNAVAILABLE", undefined, undefined],
    ["DEADLINE_EXCEEDED", undefined, undefined],
    ["UNAUTHENTICATED", undefined, undefined],
    ["PERMISSION_DENIED", undefined, undefined],
    ["FAILED_PRECONDITION", "CWSANDBOX_SERVERLESS_NOT_ALLOWED", undefined],
    ["FAILED_PRECONDITION", "CWSANDBOX_SERVERLESS_DISABLED", undefined],
    ["INVALID_ARGUMENT", "CWSANDBOX_INVALID_REQUEST", undefined],
    ["RESOURCE_EXHAUSTED", "CWSANDBOX_QUOTA_EXCEEDED", undefined],
    ["UNAVAILABLE", "CWSANDBOX_BACKEND_UNAVAILABLE", undefined],
    ["PERMISSION_DENIED", CAPACITY_EXHAUSTED, undefined],
    ["INTERNAL", "CWSANDBOX_NO_SUITABLE_RUNNER", undefined],
    ["RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED, "untrusted.example"],
    ["UNAVAILABLE", "CWSANDBOX_RUNNER_UNAVAILABLE", "proxy.example.com"],
    ["INVALID_ARGUMENT", RESOURCE_CEILING, "proxy.example.com"],
    ["INVALID_ARGUMENT", RESOURCE_CEILING, ""],
    ["RESOURCE_EXHAUSTED", RESOURCE_CEILING, undefined],
    ["UNAVAILABLE", RESOURCE_CEILING, undefined],
    ["DEADLINE_EXCEEDED", RESOURCE_CEILING, undefined],
    ["PERMISSION_DENIED", RESOURCE_CEILING, undefined],
    ["INTERNAL", RESOURCE_CEILING, undefined],
  ])("does not spill on %s %s (domain %s)", async (code, reason, domain) => {
    const error = rejection(code, reason, domain === undefined ? {} : { domain });
    const grpc = grpcClient([error, "ok"]);

    const thrown = await grpc.client
      .create(noWait({ placementSpillover: "cks_then_serverless" }))
      .catch((caught: unknown) => caught);

    expect(thrown).toBeInstanceOf(CWSandboxTransportError);
    expect((thrown as Error).cause).toBe(error);
    expect(grpc.bodies).toHaveLength(1);
  });
});

describe("placement spillover create path", () => {
  it.each([
    rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED),
    rejection("INVALID_ARGUMENT", RESOURCE_CEILING),
  ])("strict (the default) does not retry %s", async (error) => {
    const grpc = grpcClient([error, "ok"]);

    await expect(
      grpc.client.create(noWait({ placementMode: "cks", runnerIds: ["runner-a"] })),
    ).rejects.toMatchObject({ cause: error });

    expect(grpc.bodies).toHaveLength(1);
    expect(grpc.bodies[0]?.sandbox?.spec?.mode).toBe(SandboxMode.CKS);
  });

  it("spills CKS to serverless with a new request ID, no runnerIds, and the same spec", async () => {
    const grpc = grpcClient([rejection("INVALID_ARGUMENT", RESOURCE_CEILING), "ok"]);

    await grpc.client.create(
      noWait({
        placementMode: "cks",
        placementSpillover: "cks_then_serverless",
        resources: { cpu: "2", memory: "4Gi" },
        runnerIds: ["runner-a"],
        tags: ["spill"],
      }),
    );

    const [first, second] = grpc.bodies;
    expect(first?.sandbox?.spec?.mode).toBe(SandboxMode.CKS);
    expect(first?.sandbox?.spec?.runnerIds).toEqual(["runner-a"]);
    expect(second?.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second?.requestId).not.toBe(first?.requestId);
    expect(second).toEqual({
      ...first,
      requestId: second?.requestId,
      sandbox: {
        ...first?.sandbox,
        spec: { ...first?.sandbox?.spec, mode: SandboxMode.SERVERLESS, runnerIds: [] },
      },
    });
  });

  it("spills serverless to CKS", async () => {
    const grpc = grpcClient([rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED), "ok"]);

    await grpc.client.create(
      noWait({ placementMode: "serverless", placementSpillover: "serverless_then_cks" }),
    );

    expect(modes(grpc.bodies)).toEqual([SandboxMode.SERVERLESS, SandboxMode.CKS]);
    expect(grpc.bodies[1]?.requestId).not.toBe(grpc.bodies[0]?.requestId);
  });

  it.each([
    ["cks_then_serverless", SandboxMode.CKS],
    ["serverless_then_cks", SandboxMode.SERVERLESS],
  ] as const)("%s without placementMode starts in its first mode", async (spillover, mode) => {
    const grpc = grpcClient(["ok"]);

    await grpc.client.create(noWait({ placementSpillover: spillover }));

    expect(modes(grpc.bodies)).toEqual([mode]);
  });

  it.each([
    [
      rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED),
      rejection("RESOURCE_EXHAUSTED", CONSTRAINT_UNSATISFIED),
    ],
    [
      rejection("INVALID_ARGUMENT", RESOURCE_CEILING),
      rejection("INVALID_ARGUMENT", RESOURCE_CEILING),
    ],
  ])(
    "throws the spill attempt's error with the first error (%s) as its cause",
    async (first, second) => {
      const grpc = grpcClient([first, second, "ok"]);

      const thrown = await grpc.client
        .create(noWait({ placementMode: "cks", placementSpillover: "cks_then_serverless" }))
        .catch((caught: unknown) => caught);

      expect(thrown).toBeInstanceOf(CWSandboxTransportError);
      expect((thrown as Error).cause).toBe(second);
      expect(second.cause).toBe(first);
      expect(grpc.bodies).toHaveLength(2);
    },
  );

  it("does not spill after the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort(new Error("caller gave up"));
    const grpc = grpcClient([rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED), "ok"]);

    await expect(
      grpc.client.create(
        noWait({ placementSpillover: "cks_then_serverless", signal: controller.signal }),
      ),
    ).rejects.toMatchObject({ transportCode: "CANCELLED" });
    expect(grpc.bodies).toHaveLength(1);
  });
});

describe("placement spillover budgets", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function settle<T>(promise: Promise<T>): Promise<T> {
    const result = promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ error, ok: false as const }),
    );
    await vi.runAllTimersAsync();
    const outcome = await result;
    if (!outcome.ok) {
      throw outcome.error;
    }
    return outcome.value;
  }

  it("gives each placement mode its own createRetryBudgetMs", async () => {
    vi.useFakeTimers();
    const busy = () => rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED, { retrySeconds: 1 });
    const grpc = grpcClient([busy(), busy(), busy(), "ok"]);

    await settle(
      grpc.client.create(
        noWait({ createRetryBudgetMs: 1_500, placementSpillover: "cks_then_serverless" }),
      ),
    );

    // CKS: first try plus one retry spends the 1.5s budget; serverless gets a new one.
    expect(modes(grpc.bodies)).toEqual([
      SandboxMode.CKS,
      SandboxMode.CKS,
      SandboxMode.SERVERLESS,
      SandboxMode.SERVERLESS,
    ]);
    expect(grpc.bodies[1]).toBe(grpc.bodies[0]);
    expect(grpc.bodies[3]).toBe(grpc.bodies[2]);
    expect(grpc.bodies[2]?.requestId).not.toBe(grpc.bodies[0]?.requestId);
  });

  it("gives the spill attempt only the time left in timeoutMs", async () => {
    vi.useFakeTimers();
    const grpc = grpcClient([
      { elapsedMs: 1_000, reply: rejection("FAILED_PRECONDITION", "CWSANDBOX_NO_SUITABLE_RUNNER") },
      "ok",
    ]);

    await settle(
      grpc.client.create(noWait({ placementSpillover: "cks_then_serverless", timeoutMs: 3_000 })),
    );

    expect(grpc.timeouts).toEqual([3_000, 2_000]);
  });

  it("does not spill once timeoutMs is spent", async () => {
    vi.useFakeTimers();
    const busy = rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED);
    const grpc = grpcClient([{ elapsedMs: 3_000, reply: busy }, "ok"]);

    await expect(
      settle(
        grpc.client.create(noWait({ placementSpillover: "cks_then_serverless", timeoutMs: 3_000 })),
      ),
    ).rejects.toBeInstanceOf(CWSandboxResourceExhaustedError);
    expect(grpc.bodies).toHaveLength(1);
  });
});

describe("placement spillover with a caller-owned requestId", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const spill = (requestId: string): SandboxRunOptions =>
    noWait({ placementSpillover: "cks_then_serverless", requestId });

  it("keeps the caller's ID through first-mode retries and gives the spill its own ID", async () => {
    vi.useFakeTimers();
    const busy = () => rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED, { retrySeconds: 1 });
    const grpc = grpcClient([busy(), busy(), busy(), "ok"]);

    const created = grpc.client.create({ ...spill("job-42"), createRetryBudgetMs: 1_500 });
    await vi.runAllTimersAsync();
    await created;

    expect(modes(grpc.bodies)).toEqual([
      SandboxMode.CKS,
      SandboxMode.CKS,
      SandboxMode.SERVERLESS,
      SandboxMode.SERVERLESS,
    ]);
    expect(grpc.bodies.map((body) => body.requestId)).toEqual([
      "job-42",
      "job-42",
      grpc.bodies[2]?.requestId,
      grpc.bodies[2]?.requestId,
    ]);
    expect(grpc.bodies[2]?.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(grpc.bodies[2]?.requestId).not.toBe("job-42");
  });

  it("sends the same spill ID when the caller retries after an ambiguous spill", async () => {
    const busy = () => rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED);
    const grpc = grpcClient([busy(), rejection("DEADLINE_EXCEEDED"), busy(), "ok"]);

    // The spill attempt times out: the server may or may not have created it.
    await expect(grpc.client.create(spill("job-42"))).rejects.toBeInstanceOf(
      CWSandboxTransportError,
    );
    // The caller's retry spills again with the same ID, so the server can
    // return that sandbox instead of creating a second one.
    await grpc.client.create(spill("job-42"));

    expect(modes(grpc.bodies)).toEqual([
      SandboxMode.CKS,
      SandboxMode.SERVERLESS,
      SandboxMode.CKS,
      SandboxMode.SERVERLESS,
    ]);
    const ids = grpc.bodies.map((body) => body.requestId);
    expect(ids[0]).toBe("job-42");
    expect(ids[2]).toBe("job-42");
    expect(ids[1]).not.toBe("job-42");
    expect(ids[3]).toBe(ids[1]);
  });

  it("derives a different spill ID for a different caller ID", async () => {
    const busy = () => rejection("RESOURCE_EXHAUSTED", CAPACITY_EXHAUSTED);
    const grpc = grpcClient([busy(), "ok", busy(), "ok"]);

    await grpc.client.create(spill("job-42"));
    await grpc.client.create(spill("job-43"));

    expect(grpc.bodies[1]?.requestId).not.toBe(grpc.bodies[3]?.requestId);
  });
});

describe("placement validation", () => {
  const compose = new TextEncoder().encode("services:\n  main:\n    image: alpine\n");

  function countingTransport(): { readonly calls: string[]; readonly transport: SandboxTransport } {
    const calls: string[] = [];
    const base = createFakeTransport();
    return {
      calls,
      transport: {
        ...base,
        async start(request) {
          calls.push("start");
          return base.start(request);
        },
        async startFromTemplate(request) {
          calls.push("template");
          return base.startFromTemplate(request);
        },
        async startFromFile(request) {
          calls.push("file");
          return base.startFromFile(request);
        },
      },
    };
  }

  it.each([
    [{ placementMode: "auto" }, /placementMode must be "serverless" or "cks"/],
    [{ placementSpillover: "spill" }, /placementSpillover must be "strict"/],
    [
      { placementMode: "serverless", placementSpillover: "cks_then_serverless" },
      /"cks_then_serverless" requires placementMode "cks"/,
    ],
    [
      { placementMode: "cks", placementSpillover: "serverless_then_cks" },
      /"serverless_then_cks" requires placementMode "serverless"/,
    ],
    [
      { placementSpillover: "serverless_then_cks", runnerIds: ["runner-a"] },
      /"serverless_then_cks" cannot be combined with runnerIds/,
    ],
    [
      { placementMode: "serverless", runnerIds: ["runner-a"] },
      /runnerIds require placementMode "cks"/,
    ],
  ])("rejects create options %j before any RPC", async (options, message) => {
    const { calls, transport } = countingTransport();

    const thrown = await createClient(transport)
      .create(options as SandboxRunOptions)
      .catch((caught: unknown) => caught);

    expect(thrown).toBeInstanceOf(CWSandboxValidationError);
    expect((thrown as Error).message).toMatch(message);
    expect(calls).toEqual([]);
  });

  it.each(["cks_then_serverless", "serverless_then_cks"])(
    "template and Compose creates reject placementSpillover %s",
    async (placementSpillover) => {
      const { calls, transport } = countingTransport();
      const client = createClient(transport);

      await expect(
        client.runFromTemplate("template-id", { placementSpillover } as never),
      ).rejects.toThrow('placementSpillover must be "strict" for template sandboxes.');
      await expect(
        client.runFromFile(compose, { placementSpillover, primaryService: "main" } as never),
      ).rejects.toThrow('placementSpillover must be "strict" for from-file sandboxes.');
      expect(calls).toEqual([]);
    },
  );

  it("template and Compose creates accept placementMode with strict spillover", async () => {
    const { calls, transport } = countingTransport();
    const client = createClient(transport);
    const options = {
      placementMode: "cks",
      placementSpillover: "strict",
      runnerIds: ["r"],
    } as const;

    await client.runFromTemplate("template-id", { ...options, waitUntilRunning: false });
    await client.runFromFile(compose, {
      ...options,
      primaryService: "main",
      waitUntilRunning: false,
    });

    expect(calls).toEqual(["template", "file"]);
  });

  it("rejects runnerIds with serverless placement on template and Compose creates", async () => {
    const { calls, transport } = countingTransport();
    const client = createClient(transport);
    const options = { placementMode: "serverless", runnerIds: ["runner-a"] } as const;

    await expect(client.runFromTemplate("template-id", options)).rejects.toThrow(
      'runnerIds require placementMode "cks".',
    );
    await expect(
      client.runFromFile(compose, { ...options, primaryService: "main" }),
    ).rejects.toThrow('runnerIds require placementMode "cks".');
    expect(calls).toEqual([]);
  });
});
