// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { MAX_LIST_ALL_PAGES } from "./defaults.js";
import {
  CWSandboxFailedError,
  CWSandboxNotFoundError,
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxValidationError,
  isCWSandboxError,
  DEFAULT_KEEP_ALIVE_COMMAND,
  DEFAULT_LIST_ALL_TIMEOUT_MS,
  type ResourceOptions,
  type SandboxListOptions,
  type SandboxRunOptions,
} from "./index.js";
import { Sandbox } from "./sandbox.js";
import {
  createClient,
  createFakeSnapshot,
  createFakeTransport,
  createFakeVolume,
  createProcessResult,
  createTrackingTransport,
} from "./test/helpers.js";
import type { SandboxTransport } from "./transport.js";

describe("SandboxClient", () => {
  describe("lifecycle", () => {
    it("applies a per-sandbox data-plane mode without sending it on create", async () => {
      let startRequest: Parameters<SandboxTransport["start"]>[0] | undefined;
      let execRequest: Parameters<SandboxTransport["exec"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async exec(request) {
          execRequest = request;
          return createProcessResult(request.command);
        },
        async start(request) {
          startRequest = request;
          return { sandboxId: "sandbox-direct", status: "running" };
        },
      };

      const sandbox = await createClient(transport).run(["sleep", "infinity"], {
        dataPlaneMode: "direct",
        waitUntilRunning: false,
      });
      await sandbox.exec(["true"]);

      expect(startRequest).not.toHaveProperty("dataPlaneMode");
      expect(execRequest?.dataPlaneMode).toBe("direct");
    });

    it("starts a sandbox through the configured transport", async () => {
      const client = createClient();
      const command: string[] = ["echo", "hello"];

      const sandbox = await client.run(command);

      expect(sandbox).toBeInstanceOf(Sandbox);
      expect(sandbox.sandboxId).toBe("sandbox-for-echo");
    });

    it("creates a long-lived sandbox with the default keep-alive command", async () => {
      let startRequest: Parameters<SandboxTransport["start"]>[0] | undefined;
      const statuses = ["creating", "running"] as const;
      let getCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start(request) {
          startRequest = request;
          return {
            sandboxId: "sandbox-for-keepalive",
            status: "creating",
          };
        },
        async get(request) {
          const status = statuses[getCalls] ?? "running";
          getCalls += 1;
          return {
            sandboxId: request.sandboxId,
            status,
          };
        },
      };

      const sandbox = await createClient(transport).create();

      expect(sandbox).toBeInstanceOf(Sandbox);
      expect(sandbox.sandboxId).toBe("sandbox-for-keepalive");
      expect(startRequest).toMatchObject({
        command: DEFAULT_KEEP_ALIVE_COMMAND,
      });
      expect(getCalls).toBe(2);
    });

    it("waits for run sandboxes to reach running before resolving by default", async () => {
      const statuses = ["creating", "running"] as const;
      let getCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async get(request) {
          const status = statuses[getCalls] ?? "running";
          getCalls += 1;
          return {
            sandboxId: request.sandboxId,
            status,
          };
        },
      };

      await createClient(transport).run(["echo", "hello"]);

      expect(getCalls).toBe(2);
    });

    it("can return after start acceptance when waitUntilRunning is false", async () => {
      let getCalls = 0;
      let startRequest: Parameters<SandboxTransport["start"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(["creating"]),
        async start(request) {
          startRequest = request;
          return {
            sandboxId: "sandbox-for-echo",
            status: "creating",
          };
        },
        async get(request) {
          getCalls += 1;
          return createFakeTransport().get(request);
        },
      };

      const sandbox = await createClient(transport).run(["echo", "hello"], {
        tags: ["readiness-test"],
        waitUntilRunning: false,
      });

      expect(sandbox.sandboxId).toBe("sandbox-for-echo");
      expect(getCalls).toBe(0);
      expect(startRequest).toEqual({
        command: ["echo", "hello"],
        tags: ["readiness-test"],
      });
    });

    it("stops the accepted sandbox when the run readiness wait sees a failed status", async () => {
      const stoppedSandboxIds: string[] = [];
      const getStatuses: string[] = [];
      // Not a real backend sequence: `failed` is terminal. The cleanup stop's
      // status check sees `running` here only so that a stop RPC is sent,
      // which proves the cleanup ran. The realistic case is the next test.
      const base = createFakeTransport(["failed", "running"]);
      const transport: SandboxTransport = {
        ...base,
        async get(request) {
          const result = await base.get(request);
          getStatuses.push(result.status);
          return result;
        },
        async stop(request) {
          stoppedSandboxIds.push(request.sandboxId);
          await base.stop(request);
        },
      };

      await expect(createClient(transport).run(["echo", "hello"])).rejects.toBeInstanceOf(
        CWSandboxFailedError,
      );
      expect(stoppedSandboxIds).toEqual(["sandbox-for-echo"]);
      expect(getStatuses).toEqual(["failed", "running", "terminated"]);
    });

    it("sends no stop request when the run readiness wait sees a terminal failed status", async () => {
      const getStatuses: string[] = [];
      let stopCalls = 0;
      const base = createFakeTransport(["failed"]);
      const transport: SandboxTransport = {
        ...base,
        async get(request) {
          const result = await base.get(request);
          getStatuses.push(result.status);
          return result;
        },
        async stop() {
          stopCalls += 1;
        },
      };

      await expect(createClient(transport).run(["echo", "hello"])).rejects.toBeInstanceOf(
        CWSandboxFailedError,
      );
      expect(getStatuses).toEqual(["failed", "failed"]);
      expect(stopCalls).toBe(0);
    });

    it("stops the accepted sandbox and rejects with the abort reason when run is aborted", async () => {
      const controller = new AbortController();
      const reason = new Error("caller aborted");
      const stopRequests: Parameters<SandboxTransport["stop"]>[0][] = [];
      const base = createFakeTransport(["creating"]);
      const transport: SandboxTransport = {
        ...base,
        async get(request) {
          const result = await base.get(request);
          controller.abort(reason);
          return result;
        },
        async stop(request) {
          stopRequests.push(request);
          await base.stop(request);
        },
      };

      await expect(
        createClient(transport).run(["echo", "hello"], { signal: controller.signal }),
      ).rejects.toBe(reason);
      expect(stopRequests.map((request) => request.sandboxId)).toEqual(["sandbox-for-echo"]);
    });

    it("stops the accepted sandbox when the create readiness wait times out", async () => {
      const stopRequests: Parameters<SandboxTransport["stop"]>[0][] = [];
      const base = createFakeTransport(["creating"]);
      const transport: SandboxTransport = {
        ...base,
        async stop(request) {
          stopRequests.push(request);
          await base.stop(request);
        },
      };

      await expect(createClient(transport).create({ timeoutMs: 20 })).rejects.toBeInstanceOf(
        CWSandboxTimeoutError,
      );
      expect(stopRequests.map((request) => request.sandboxId)).toEqual(["sandbox-for-/bin/sh"]);
    });

    it("rethrows the run readiness error when cleanup stop also fails", async () => {
      const readinessError = new Error("readiness failed");
      const stopError = new Error("stop failed");
      let getCalls = 0;
      let stopCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async get(request) {
          getCalls += 1;
          if (getCalls === 1) {
            throw readinessError;
          }
          return { sandboxId: request.sandboxId, status: "running" };
        },
        async stop() {
          stopCalls += 1;
          throw stopError;
        },
      };

      let thrown: unknown;
      try {
        await createClient(transport).run(["echo", "hello"]);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(readinessError);
      expect(stopCalls).toBe(1);
    });

    it("does not stop the sandbox when run skips the readiness wait", async () => {
      let stopCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(["failed"]),
        async stop() {
          stopCalls += 1;
        },
      };

      const sandbox = await createClient(transport).run(["echo", "hello"], {
        waitUntilRunning: false,
      });

      expect(sandbox.sandboxId).toBe("sandbox-for-echo");
      expect(stopCalls).toBe(0);
    });

    it("reconnects to an existing sandbox by id", async () => {
      let getRequest: Parameters<SandboxTransport["get"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async get(request) {
          getRequest = request;
          return {
            runnerId: "runner-id",
            sandboxId: request.sandboxId,
            status: "running",
          };
        },
      };

      const sandbox = await createClient(transport).fromId("sandbox-123", { timeoutMs: 1234 });

      expect(sandbox).toBeInstanceOf(Sandbox);
      expect(sandbox.sandboxId).toBe("sandbox-123");
      expect(sandbox.runnerId).toBe("runner-id");
      expect(getRequest).toEqual({
        sandboxId: "sandbox-123",
        timeoutMs: 1234,
      });
    });

    it("applies a data-plane mode when reconnecting", async () => {
      let execRequest: Parameters<SandboxTransport["exec"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async exec(request) {
          execRequest = request;
          return createProcessResult(request.command);
        },
      };
      const sandbox = await createClient(transport).fromId("sandbox-123", {
        dataPlaneMode: "gateway",
      });

      await sandbox.exec(["true"]);

      expect(execRequest?.dataPlaneMode).toBe("gateway");
    });

    it("gets fresh sandbox metadata by id", async () => {
      const startedAt = new Date("2026-06-24T15:00:00.000Z");
      let getRequest: Parameters<SandboxTransport["get"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async get(request) {
          getRequest = request;
          return {
            runnerId: "runner-id",
            sandboxId: request.sandboxId,
            startedAt,
            status: "running",
          };
        },
      };

      const result = await createClient(transport).get("sandbox-123", { timeoutMs: 1234 });

      expect(result).toEqual({
        runnerId: "runner-id",
        sandboxId: "sandbox-123",
        startedAt,
        status: "running",
      });
      expect(getRequest).toEqual({
        sandboxId: "sandbox-123",
        timeoutMs: 1234,
      });
    });

    it("propagates not-found errors from get", async () => {
      const error = new CWSandboxNotFoundError("Sandbox not found.");
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async get() {
          throw error;
        },
      };

      await expect(createClient(transport).get("missing-sandbox")).rejects.toBe(error);
    });

    it("lists sandboxes through the configured transport", async () => {
      let listRequest: Parameters<SandboxTransport["list"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list(options) {
          listRequest = options;
          return {
            nextPageToken: "next-page",
            sandboxes: [
              {
                sandboxId: "sandbox-123",
                status: "running",
              },
            ],
          };
        },
      };

      const result = await createClient(transport).list({
        pageSize: 10,
        pageToken: "page-1",
        showTerminated: true,
        status: "running",
        tags: ["tag-a"],
        timeoutMs: 1234,
      });

      expect(result).toEqual({
        nextPageToken: "next-page",
        sandboxes: [
          {
            sandboxId: "sandbox-123",
            status: "running",
          },
        ],
      });
      expect(listRequest).toEqual({
        showTerminated: true,
        pageSize: 10,
        pageToken: "page-1",
        status: "running",
        tags: ["tag-a"],
        timeoutMs: 1234,
      });
    });

    it("lists all sandboxes across pages as Sandbox handles", async () => {
      const listRequests: Parameters<SandboxTransport["list"]>[0][] = [];
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list(options) {
          listRequests.push(options);
          if (listRequests.length === 1) {
            return {
              nextPageToken: "page-2",
              sandboxes: [
                {
                  sandboxId: "sandbox-a",
                  status: "running",
                },
              ],
            };
          }
          if (listRequests.length === 2) {
            return {
              nextPageToken: "page-3",
              sandboxes: [
                {
                  sandboxId: "sandbox-b",
                  status: "running",
                },
              ],
            };
          }
          return {
            sandboxes: [
              {
                sandboxId: "sandbox-c",
                status: "running",
              },
            ],
          };
        },
      };

      const sandboxes = await createClient(transport).listAll({
        pageSize: 10,
        tags: ["tag-a"],
        timeoutMs: 5_000,
      });

      expect(sandboxes).toHaveLength(3);
      expect(sandboxes.every((sandbox) => sandbox instanceof Sandbox)).toBe(true);
      expect(sandboxes.map((sandbox) => sandbox.sandboxId)).toEqual([
        "sandbox-a",
        "sandbox-b",
        "sandbox-c",
      ]);
      expect(listRequests).toHaveLength(3);
      expect(listRequests[0]).toMatchObject({ pageSize: 10, tags: ["tag-a"] });
      expect(listRequests[1]).toMatchObject({
        pageSize: 10,
        pageToken: "page-2",
        tags: ["tag-a"],
      });
      expect(listRequests[2]).toMatchObject({
        pageSize: 10,
        pageToken: "page-3",
        tags: ["tag-a"],
      });
    });

    it("yields sandboxes one by one via listSandboxes", async () => {
      let calls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          calls += 1;
          if (calls === 1) {
            return {
              nextPageToken: "page-2",
              sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
            };
          }
          return {
            sandboxes: [{ sandboxId: "sandbox-b", status: "running" }],
          };
        },
      };

      const ids: string[] = [];
      for await (const sandbox of createClient(transport).listSandboxes({ timeoutMs: 5_000 })) {
        ids.push(sandbox.sandboxId);
      }

      expect(ids).toEqual(["sandbox-a", "sandbox-b"]);
    });

    it("yields sandboxes page by page via listSandboxes().byPage()", async () => {
      let calls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          calls += 1;
          if (calls === 1) {
            return {
              nextPageToken: "page-2",
              sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
            };
          }
          return {
            sandboxes: [{ sandboxId: "sandbox-b", status: "running" }],
          };
        },
      };

      const pages: string[][] = [];
      for await (const page of createClient(transport)
        .listSandboxes({ timeoutMs: 5_000 })
        .byPage()) {
        pages.push(page.map((sandbox) => sandbox.sandboxId));
      }

      expect(pages).toEqual([["sandbox-a"], ["sandbox-b"]]);
    });

    it("collects sandboxes via listSandboxes().collect()", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          return {
            sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
          };
        },
      };

      const sandboxes = await createClient(transport).listSandboxes({ timeoutMs: 5_000 }).collect();

      expect(sandboxes.map((sandbox) => sandbox.sandboxId)).toEqual(["sandbox-a"]);
      expect(sandboxes.every((sandbox) => sandbox instanceof Sandbox)).toBe(true);
    });

    it("applies the default listAll timeout budget when timeoutMs is omitted", async () => {
      vi.useFakeTimers();
      let listRequest: Parameters<SandboxTransport["list"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list(options) {
          listRequest = options;
          return { sandboxes: [] };
        },
      };

      try {
        await createClient(transport).listAll({ tags: ["tag-a"] });
        expect(listRequest?.timeoutMs).toBe(DEFAULT_LIST_ALL_TIMEOUT_MS);
      } finally {
        vi.useRealTimers();
      }
    });

    it("treats timeoutMs as a wall-clock budget across pages", async () => {
      vi.useFakeTimers();
      const timeouts: number[] = [];

      try {
        const transport: SandboxTransport = {
          ...createFakeTransport(),
          async list(options) {
            timeouts.push(options.timeoutMs ?? -1);
            vi.advanceTimersByTime(40);
            if (timeouts.length === 1) {
              return {
                nextPageToken: "page-2",
                sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
              };
            }
            return {
              sandboxes: [{ sandboxId: "sandbox-b", status: "running" }],
            };
          },
        };

        await createClient(transport).listAll({ timeoutMs: 100 });

        expect(timeouts).toEqual([100, 60]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("times out when the listAll wall-clock budget is exhausted", async () => {
      vi.useFakeTimers();

      try {
        const transport: SandboxTransport = {
          ...createFakeTransport(),
          async list() {
            vi.advanceTimersByTime(100);
            return {
              nextPageToken: "page-2",
              sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
            };
          },
        };

        await expect(createClient(transport).listAll({ timeoutMs: 100 })).rejects.toThrow(
          CWSandboxTimeoutError,
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it("detects repeated listAll page tokens", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          return {
            nextPageToken: "same-token",
            sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
          };
        },
      };

      await expect(createClient(transport).listAll({ timeoutMs: 5_000 })).rejects.toThrow(
        CWSandboxTransportError,
      );
    });

    it("rejects when listAll exceeds the page cap", async () => {
      let calls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          calls += 1;
          return {
            nextPageToken: `token-${calls}`,
            sandboxes: [{ sandboxId: `sandbox-${calls}`, status: "running" }],
          };
        },
      };

      await expect(createClient(transport).listAll({ timeoutMs: 60_000 })).rejects.toThrow(
        CWSandboxTransportError,
      );
      expect(calls).toBe(MAX_LIST_ALL_PAGES);
    });

    it("honors AbortSignal during listAll", async () => {
      const controller = new AbortController();
      const reason = new Error("aborted");
      controller.abort(reason);

      await expect(
        createClient().listAll({ signal: controller.signal, timeoutMs: 5_000 }),
      ).rejects.toBe(reason);
    });

    it("discards partial results when a later listAll page fails", async () => {
      let calls = 0;
      const error = new Error("list failed");
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          calls += 1;
          if (calls === 1) {
            return {
              nextPageToken: "page-2",
              sandboxes: [{ sandboxId: "sandbox-a", status: "running" }],
            };
          }
          throw error;
        },
      };

      await expect(createClient(transport).listAll({ timeoutMs: 5_000 })).rejects.toBe(error);
    });

    it("deletes sandboxes through the configured transport", async () => {
      let deleteRequest: Parameters<SandboxTransport["delete"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async delete(request) {
          deleteRequest = request;
        },
      };

      await createClient(transport).delete("sandbox-123", { timeoutMs: 1234 });

      expect(deleteRequest).toEqual({
        sandboxId: "sandbox-123",
        timeoutMs: 1234,
      });
    });

    it("treats missing sandboxes as already deleted when missingOk is true", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async delete(request) {
          throw new CWSandboxNotFoundError(`Sandbox '${request.sandboxId}' not found.`);
        },
      };

      await expect(
        createClient(transport).delete("missing-sandbox", { missingOk: true }),
      ).resolves.toBeUndefined();
    });

    it("raises not-found on delete when missingOk is false", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async delete(request) {
          throw new CWSandboxNotFoundError(`Sandbox '${request.sandboxId}' not found.`);
        },
      };

      await expect(createClient(transport).delete("missing-sandbox")).rejects.toBeInstanceOf(
        CWSandboxNotFoundError,
      );
    });

    it("propagates non-not-found delete errors", async () => {
      const error = new Error("delete failed");
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async delete() {
          throw error;
        },
      };

      await expect(createClient(transport).delete("sandbox-123")).rejects.toBe(error);
    });

    it("deletes snapshots through the configured transport", async () => {
      let deleteRequest: Parameters<SandboxTransport["deleteFileSystemSnapshot"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async deleteFileSystemSnapshot(request) {
          deleteRequest = request;
        },
      };

      await createClient(transport).deleteSnapshot("snap-123", { timeoutMs: 1234 });

      expect(deleteRequest).toEqual({
        snapshotId: "snap-123",
        timeoutMs: 1234,
      });
    });

    it("passes allowMissing when deleteSnapshot missingOk is true", async () => {
      let deleteRequest: Parameters<SandboxTransport["deleteFileSystemSnapshot"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async deleteFileSystemSnapshot(request) {
          deleteRequest = request;
        },
      };

      await createClient(transport).deleteSnapshot("snap-123", { missingOk: true });

      expect(deleteRequest).toEqual({
        allowMissing: true,
        snapshotId: "snap-123",
      });
    });

    it("treats missing snapshots as already deleted when missingOk is true", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async deleteFileSystemSnapshot(request) {
          throw new CWSandboxNotFoundError(`Snapshot '${request.snapshotId}' not found.`);
        },
      };

      await expect(
        createClient(transport).deleteSnapshot("missing-snap", { missingOk: true }),
      ).resolves.toBeUndefined();
    });

    it("raises not-found on deleteSnapshot when missingOk is false", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async deleteFileSystemSnapshot(request) {
          throw new CWSandboxNotFoundError(`Snapshot '${request.snapshotId}' not found.`);
        },
      };

      await expect(createClient(transport).deleteSnapshot("missing-snap")).rejects.toBeInstanceOf(
        CWSandboxNotFoundError,
      );
    });

    it("does not swallow FSS_NOT_READY on deleteSnapshot when missingOk is true", async () => {
      const error = new CWSandboxTransportError("still creating", {
        domain: "cwsandbox.com",
        reason: "CWSANDBOX_FSS_NOT_READY",
      });
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async deleteFileSystemSnapshot() {
          throw error;
        },
      };

      await expect(
        createClient(transport).deleteSnapshot("snap-creating", { missingOk: true }),
      ).rejects.toBe(error);
    });

    it("gets a snapshot record without waiting for READY", async () => {
      let getRequest: Parameters<SandboxTransport["getFileSystemSnapshot"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getFileSystemSnapshot(request) {
          getRequest = request;
          return createFakeSnapshot(request.snapshotId, { state: "creating", trigger: "manual" });
        },
      };

      await expect(createClient(transport).getSnapshot("snap-creating")).resolves.toEqual({
        snapshotId: "snap-creating",
        state: "creating",
        trigger: "manual",
      });
      expect(getRequest).toEqual({
        snapshotId: "snap-creating",
        timeoutMs: DEFAULT_LIST_ALL_TIMEOUT_MS,
      });
    });

    it("raises not-found on getSnapshot", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getFileSystemSnapshot(request) {
          throw new CWSandboxNotFoundError(`Snapshot '${request.snapshotId}' not found.`);
        },
      };

      await expect(createClient(transport).getSnapshot("missing-snap")).rejects.toBeInstanceOf(
        CWSandboxNotFoundError,
      );
    });

    it("does not retry inspect Get on TimeoutError", async () => {
      let getCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getFileSystemSnapshot() {
          getCalls += 1;
          throw new CWSandboxTimeoutError("inspect deadline");
        },
      };

      await expect(createClient(transport).getSnapshot("snap-timeout")).rejects.toThrow(
        CWSandboxTimeoutError,
      );
      expect(getCalls).toBe(1);
    });

    it("sends scope and sourceSandboxId on every listSnapshots page and filters state client-side", async () => {
      const listRequests: Parameters<SandboxTransport["listFileSystemSnapshots"]>[0][] = [];
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async listFileSystemSnapshots(request) {
          listRequests.push(request);
          if (request.pageToken === undefined) {
            return {
              nextPageToken: "page-2",
              snapshots: [
                createFakeSnapshot("snap-a", {
                  scope: "user",
                  sourceSandboxId: "sbx-1",
                  state: "ready",
                }),
                createFakeSnapshot("snap-org", {
                  scope: "tenant_org",
                  sourceSandboxId: "sbx-1",
                  state: "ready",
                }),
                createFakeSnapshot("snap-b", {
                  scope: "user",
                  sourceSandboxId: "sbx-2",
                  state: "ready",
                }),
              ],
            };
          }
          return {
            snapshots: [
              createFakeSnapshot("snap-c", {
                scope: "user",
                sourceSandboxId: "sbx-1",
                state: "creating",
              }),
            ],
          };
        },
      };

      class PrivateFilter {
        get scope() {
          return "user" as const;
        }
        get sourceSandboxId() {
          return "sbx-1";
        }
        get state() {
          return "ready" as const;
        }
      }
      await expect(createClient(transport).listSnapshots(new PrivateFilter())).resolves.toEqual([
        createFakeSnapshot("snap-a", { scope: "user", sourceSandboxId: "sbx-1", state: "ready" }),
      ]);
      expect(listRequests).toHaveLength(2);
      expect(listRequests[0]).toMatchObject({ sourceSandboxId: "sbx-1", scope: "user" });
      expect(listRequests[0]).not.toHaveProperty("pageToken");
      expect(listRequests[0]).not.toHaveProperty("pageSize");
      expect(listRequests[0]).not.toHaveProperty("state");
      expect(listRequests[1]).toMatchObject({
        pageToken: "page-2",
        sourceSandboxId: "sbx-1",
        scope: "user",
      });
      expect(listRequests[1]).not.toHaveProperty("pageSize");
    });

    it("honors a computed private scope on list", async () => {
      const defaults = new Proxy(
        { timeoutMs: 5000 },
        {
          get: (target, key) => (key === "scope" ? "user" : Reflect.get(target, key)),
        },
      );
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async listFileSystemSnapshots(request) {
          expect(request.scope).toBe("user");
          return { snapshots: [createFakeSnapshot("org", { scope: "tenant_org" })] };
        },
      };
      await expect(createClient(transport).listSnapshots(defaults)).resolves.toEqual([]);
    });

    it("omits sourceSandboxId from listSnapshots requests when no source filter is set", async () => {
      const listRequests: Parameters<SandboxTransport["listFileSystemSnapshots"]>[0][] = [];
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async listFileSystemSnapshots(request) {
          listRequests.push(request);
          return {
            snapshots: [
              createFakeSnapshot("snap-a", { sourceSandboxId: "sbx-1" }),
              createFakeSnapshot("snap-b", { sourceSandboxId: "sbx-2" }),
            ],
          };
        },
      };

      await expect(createClient(transport).listSnapshots()).resolves.toHaveLength(2);
      expect(listRequests).toHaveLength(1);
      expect(listRequests[0]).not.toHaveProperty("sourceSandboxId");
      expect(listRequests[0]).not.toHaveProperty("scope");
    });
  });

  describe("volumes", () => {
    it("creates a managed volume and forwards the options", async () => {
      let createRequest: Parameters<SandboxTransport["createVolume"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async createVolume(request) {
          createRequest = request;
          return createFakeVolume(request.volumeId, {
            source: request.source,
            state: "validating",
          });
        },
      };

      const volume = await createClient(transport).createVolume("team-data", {
        source: { managed: {} },
        description: "shared",
        readOnly: true,
        requestId: "req-1",
        timeoutMs: 5_000,
      });

      expect(createRequest).toEqual({
        description: "shared",
        readOnly: true,
        requestId: "req-1",
        source: { managed: {} },
        timeoutMs: 5_000,
        volumeId: "team-data",
      });
      expect(volume.state).toBe("validating");
      expect(volume.source).toEqual({ managed: {} });
    });

    it("creates a pvc volume with the given source", async () => {
      let createRequest: Parameters<SandboxTransport["createVolume"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async createVolume(request) {
          createRequest = request;
          return createFakeVolume(request.volumeId, { source: request.source });
        },
      };
      const source = {
        pvc: { runnerId: "runner-1", namespace: "ml", claimName: "data", subPath: "datasets" },
      } as const;

      await createClient(transport).createVolume("claim-data", { source });

      expect(createRequest).toEqual({ source, volumeId: "claim-data" });
    });

    it("rejects an empty volume id and a malformed source before any RPC", async () => {
      let calls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async createVolume(request) {
          calls += 1;
          return createFakeVolume(request.volumeId);
        },
      };
      const client = createClient(transport);

      await expect(client.createVolume("", { source: { managed: {} } })).rejects.toBeInstanceOf(
        CWSandboxValidationError,
      );
      await expect(
        client.createVolume("x", { source: { pvc: {} } as never }),
      ).rejects.toBeInstanceOf(CWSandboxValidationError);
      expect(calls).toBe(0);
    });

    it("gets a volume with the default inspect timeout", async () => {
      let getRequest: Parameters<SandboxTransport["getVolume"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getVolume(request) {
          getRequest = request;
          return createFakeVolume(request.volumeId, { attachedSandboxCount: 3 });
        },
      };

      const volume = await createClient(transport).getVolume("team-data");

      expect(volume.attachedSandboxCount).toBe(3);
      expect(getRequest?.volumeId).toBe("team-data");
      // Per-attempt timeout is bounded by the transient-retry helper, not the whole budget.
      expect(getRequest?.timeoutMs).toBeGreaterThan(0);
      expect(getRequest?.timeoutMs).toBeLessThanOrEqual(DEFAULT_LIST_ALL_TIMEOUT_MS);
    });

    it("lists every page and forwards filters", async () => {
      const listRequests: Parameters<SandboxTransport["listVolumes"]>[0][] = [];
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async listVolumes(request) {
          listRequests.push(request);
          if (request.pageToken === undefined) {
            return { volumes: [createFakeVolume("a")], nextPageToken: "page-2" };
          }
          return { volumes: [createFakeVolume("b")] };
        },
      };

      const volumes = await createClient(transport).listVolumes({
        runnerIds: ["runner-1"],
        states: ["ready"],
      });

      expect(volumes.map((volume) => volume.volumeId)).toEqual(["a", "b"]);
      expect(listRequests).toHaveLength(2);
      expect(listRequests[0]).toMatchObject({ runnerIds: ["runner-1"], states: ["ready"] });
      expect(listRequests[0]).not.toHaveProperty("pageToken");
      expect(listRequests[1]).toMatchObject({ pageToken: "page-2", states: ["ready"] });
    });

    it("updates the description only", async () => {
      let updateRequest: Parameters<SandboxTransport["updateVolume"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async updateVolume(request) {
          updateRequest = request;
          return createFakeVolume(request.volumeId, { description: request.description });
        },
      };

      const volume = await createClient(transport).updateVolume("team-data", {
        description: "renamed",
      });

      expect(updateRequest).toEqual({ description: "renamed", volumeId: "team-data" });
      expect(volume.description).toBe("renamed");
    });

    it("deletes with missingOk swallowing not-found and sending allowMissing", async () => {
      let deleteRequest: Parameters<SandboxTransport["deleteVolume"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async deleteVolume(request) {
          deleteRequest = request;
          throw new CWSandboxNotFoundError("Volume 'gone' not found.");
        },
      };
      const client = createClient(transport);

      await expect(client.deleteVolume("gone", { missingOk: true, force: true })).resolves.toBe(
        undefined,
      );
      expect(deleteRequest).toEqual({ allowMissing: true, force: true, volumeId: "gone" });
      await expect(client.deleteVolume("gone")).rejects.toBeInstanceOf(CWSandboxNotFoundError);
    });

    it("validates a volume", async () => {
      let validateRequest: Parameters<SandboxTransport["validateVolume"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async validateVolume(request) {
          validateRequest = request;
          return createFakeVolume(request.volumeId, { lastValidatedAt: new Date(0) });
        },
      };

      const volume = await createClient(transport).validateVolume("team-data");

      expect(validateRequest).toMatchObject({ volumeId: "team-data" });
      expect(volume.lastValidatedAt).toEqual(new Date(0));
    });

    it("waits until the volume is ready", async () => {
      const states = ["validating", "validating", "ready"] as const;
      let gets = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getVolume(request) {
          const state = states[Math.min(gets, states.length - 1)] ?? "ready";
          gets += 1;
          return createFakeVolume(request.volumeId, { state });
        },
      };

      const volume = await createClient(transport).waitUntilVolumeReady("team-data", {
        pollIntervalMs: 1,
      });

      expect(volume.state).toBe("ready");
      expect(gets).toBe(3);
    });

    it("fails fast when the volume reaches error, carrying the reason", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getVolume(request) {
          return createFakeVolume(request.volumeId, {
            state: "error",
            stateReason: "claim not found",
          });
        },
      };

      await expect(
        createClient(transport).waitUntilVolumeReady("claim-data", { pollIntervalMs: 1 }),
      ).rejects.toMatchObject({
        constructor: CWSandboxTransportError,
        message: expect.stringContaining("claim not found"),
      });
    });

    it("times out while the volume is still validating", async () => {
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async getVolume(request) {
          return createFakeVolume(request.volumeId, { state: "validating" });
        },
      };

      await expect(
        createClient(transport).waitUntilVolumeReady("team-data", {
          pollIntervalMs: 1,
          timeoutMs: 20,
        }),
      ).rejects.toBeInstanceOf(CWSandboxTimeoutError);
    });
  });

  describe("validation", () => {
    it("forwards a caller-owned create requestId and rejects a blank one", async () => {
      const requests: (string | undefined)[] = [];
      const base = createFakeTransport();
      const transport: SandboxTransport = {
        ...base,
        async start(request) {
          requests.push(request.requestId);
          return base.start(request);
        },
      };
      await createClient(transport).create({
        requestId: "launch-1",
        waitUntilRunning: false,
      });
      expect(requests).toEqual(["launch-1"]);
      await expect(createClient(transport).create({ requestId: " " })).rejects.toThrow(
        CWSandboxValidationError,
      );
    });
    it("throws a typed validation error for invalid list page sizes", async () => {
      const client = createClient();

      await expect(client.list({ pageSize: -1 })).rejects.toThrow(CWSandboxValidationError);
      await expect(client.list({ pageSize: 1.5 })).rejects.toThrow(CWSandboxValidationError);
      await expect(client.list({ pageSize: Number.NaN })).rejects.toThrow(CWSandboxValidationError);
      await expect(client.listAll({ pageSize: -1 })).rejects.toThrow(CWSandboxValidationError);
    });

    it("rejects invalid volumeIds list filters before the transport", async () => {
      const client = createClient();

      await expect(client.list({ volumeIds: ["vol-1", "vol-1"] })).rejects.toThrow(
        "volumeIds contains duplicate value: vol-1",
      );
      await expect(client.list({ volumeIds: [""] })).rejects.toThrow(
        "volumeIds must not contain empty values",
      );
    });

    it("rejects removed v1beta2 list keys before the transport", async () => {
      let listCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async list() {
          listCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.listAll({ includeStopped: true } as unknown as SandboxListOptions),
      ).rejects.toThrow(/includeStopped is not supported in v1/);
      await expect(
        client.listAll({ profileIds: ["profile-id"] } as unknown as SandboxListOptions),
      ).rejects.toThrow(/profileIds is not supported in v1/);
      await expect(
        client.listAll({ profileNames: ["default"] } as unknown as SandboxListOptions),
      ).rejects.toThrow(/profileNames is not supported in v1/);

      expect(listCalls).toBe(0);
    });

    it("rejects empty snapshot ids and invalid listSnapshots filters", async () => {
      const client = createClient();

      await expect(client.getSnapshot("")).rejects.toThrow(CWSandboxValidationError);
      await expect(client.getSnapshot("   ")).rejects.toThrow(CWSandboxValidationError);
      await expect(client.listSnapshots({ scope: "users" as never })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.listSnapshots({ state: "bogus" as "ready" })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.listSnapshots({ pageToken: "next" } as never)).rejects.toThrow(
        /pageToken is not supported in v1/,
      );
      await expect(client.listSnapshots({ pageSize: 10 } as never)).rejects.toThrow(
        /pageSize is not supported in v1/,
      );
    });

    it("throws a typed validation error for empty run commands", async () => {
      const client = createClient();

      await expect(client.run([])).rejects.toThrow(CWSandboxValidationError);
    });

    it("throws a typed validation error for invalid mounted file paths", async () => {
      const client = createClient();

      await expect(
        client.run(["python"], {
          mountedFiles: [{ content: "print('hello')", path: "" }],
        }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], {
          mountedFiles: [{ content: "print('hello')", path: "workspace/main.py" }],
        }),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it("rejects invalid fileSystemSnapshot mount paths before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(client.create({ fileSystemSnapshot: { mountPath: "/" } })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(
        client.create({ fileSystemSnapshot: { mountPath: "/etc/passwd" } }),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startCalls).toBe(0);
    });

    it("rejects fileSystemSnapshot and volumes together before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.create({
          fileSystemSnapshot: { mountPath: "/workspace" },
          volumes: [{ mountPath: "/data", name: "data" }],
        }),
      ).rejects.toThrow(/fileSystemSnapshot and volumes cannot be used together/);
      expect(startCalls).toBe(0);
    });

    it("rejects an empty volumes array before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(client.create({ volumes: [] })).rejects.toThrow(/volumes must not be empty/);
      expect(startCalls).toBe(0);
    });

    it("rejects invalid objectStorageAccess prefixes before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.create({
          objectStorageAccess: {
            buckets: ["ok"],
            objectPrefix: "tenants/org-abc/cache",
            permission: "read",
          },
        }),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startCalls).toBe(0);
    });

    it("throws a typed validation error for duplicate mounted file paths", async () => {
      const client = createClient();

      await expect(
        client.run(["python"], {
          mountedFiles: [
            { content: "one", path: "/workspace/main.py" },
            { content: "two", path: "/workspace/main.py" },
          ],
        }),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it("throws a typed validation error for invalid resource values", async () => {
      const client = createClient();

      await expect(client.run(["python"], { resources: {} })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { resources: { cpu: "" } })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { resources: { memory: "" } })).rejects.toThrow(
        CWSandboxValidationError,
      );
    });

    it("throws a typed validation error for invalid advanced resources", async () => {
      const client = createClient();
      const missingLimits = {
        requests: { cpu: "1" },
      } as unknown as ResourceOptions;
      const mixedShape = {
        cpu: "1",
        limits: { cpu: "2" },
        requests: { cpu: "1" },
      } as unknown as ResourceOptions;

      await expect(
        client.run(["python"], {
          resources: missingLimits,
        }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], {
          resources: mixedShape,
        }),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it.each([
      { cpu: "2", memory: "8Gi", gpu: { count: 1 } },
      { gpu: { count: 2, type: "H100" } },
      { gpu: { count: 1, memoryGb: 80 } },
      { requests: { cpu: "1" }, limits: { cpu: "2" }, gpu: { count: 1 } },
    ] as const)("passes valid GPU resources %j to the transport", async (resources) => {
      let startRequest: Parameters<SandboxTransport["start"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start(request) {
          startRequest = request;
          return { sandboxId: "sandbox-gpu", status: "running" };
        },
      };

      await createClient(transport).run(["python"], { resources, waitUntilRunning: false });

      expect(startRequest?.resources).toEqual(resources);
    });

    it.each([
      [{ gpu: {} }, /resources\.gpu\.count must be a positive integer/],
      [{ gpu: { count: 0 } }, /resources\.gpu\.count must be a positive integer/],
      [{ gpu: { count: -1 } }, /resources\.gpu\.count must be a positive integer/],
      [{ gpu: { count: 1.5 } }, /resources\.gpu\.count must be a positive integer/],
      [{ gpu: { count: "1" } }, /resources\.gpu\.count must be a positive integer/],
      [{ gpu: { count: true } }, /resources\.gpu\.count must be a positive integer/],
      [{ gpu: { count: 1, type: "" } }, /resources\.gpu\.type must be a non-empty string/],
      [{ gpu: { count: 1, type: 1 } }, /resources\.gpu\.type must be a non-empty string/],
      [{ gpu: { count: 1, memoryGb: 0 } }, /resources\.gpu\.memoryGb must be a positive integer/],
      [{ gpu: { count: 1, memoryGb: 8.5 } }, /resources\.gpu\.memoryGb must be a positive integer/],
      [
        { gpu: { count: 1, type: "H100", memoryGb: 80 } },
        /resources\.gpu must not set both type and memoryGb/,
      ],
      [{ gpu: { count: 1, memory_gb: 80 } }, /resources\.gpu\.memory_gb is not a recognized/],
      [{ gpu: 1 }, /resources\.gpu must be an object/],
      [{ gpu: null }, /resources\.gpu must be an object/],
      [
        { requests: { cpu: "1" }, limits: { cpu: "2" }, gpu: { count: 0 } },
        /resources\.gpu\.count must be a positive integer/,
      ],
      [
        { requests: { cpu: "1", gpu: { count: 1 } }, limits: { cpu: "2" } },
        /resources\.requests\.gpu is not supported; set resources\.gpu instead/,
      ],
      [
        { requests: { cpu: "1" }, limits: { cpu: "2", gpu: { count: 1 } } },
        /resources\.limits\.gpu is not supported; set resources\.gpu instead/,
      ],
    ])("rejects invalid GPU resources %j before the transport", async (resources, message) => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };

      await expect(
        createClient(transport).run(["python"], { resources: resources as never }),
      ).rejects.toThrow(message);
      await expect(
        createClient(transport).run(["python"], { resources: resources as never }),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startCalls).toBe(0);
    });

    it("rejects invalid GPU resources on template overrides", async () => {
      await expect(
        createClient().runFromTemplate("template-123", {
          containerImage: "python:3.12",
          resources: { gpu: { count: 0 } },
        }),
      ).rejects.toThrow(/resources\.gpu\.count must be a positive integer/);
    });

    it("throws a typed validation error for invalid selector values", async () => {
      const client = createClient();

      await expect(client.run(["python"], { runnerIds: ["runner", "runner"] })).rejects.toThrow(
        CWSandboxValidationError,
      );
    });

    it("throws a typed validation error for invalid tag values", async () => {
      const client = createClient();
      const tooLongTag = "a".repeat(60);

      await expect(client.run(["python"], { tags: [""] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { tags: ["tag", "tag"] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { tags: ["tag:invalid"] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { tags: ["invalid-"] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { tags: [tooLongTag] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.list({ tags: [""] })).rejects.toThrow(CWSandboxValidationError);
      await expect(client.list({ tags: ["tag", "tag"] })).rejects.toThrow(CWSandboxValidationError);
      await expect(client.list({ tags: ["tag:invalid"] })).rejects.toThrow(
        CWSandboxValidationError,
      );
    });

    it("throws a typed validation error for invalid annotations", async () => {
      const client = createClient();
      const tooManyAnnotations = Object.fromEntries(
        Array.from({ length: 101 }, (_, index) => [`key-${index}`, "value"]),
      );
      const nullAnnotations = { annotations: null } as unknown as SandboxRunOptions;
      const arrayAnnotations = { annotations: ["value"] } as unknown as SandboxRunOptions;
      const nonStringAnnotation = {
        annotations: { key: 123 },
      } as unknown as SandboxRunOptions;

      await expect(client.run(["python"], { annotations: { "": "value" } })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { annotations: { key: "" } })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { annotations: tooManyAnnotations })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], nullAnnotations)).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], arrayAnnotations)).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], nonStringAnnotation)).rejects.toThrow(
        CWSandboxValidationError,
      );
    });

    it("throws a typed validation error for invalid secrets", async () => {
      const client = createClient();

      await expect(
        client.run(["python"], { secrets: [{ store: "", name: "HF_TOKEN" }] }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], {
          environmentVariables: { HF_TOKEN: "plaintext" },
          secrets: [{ store: "wandb-team-secrets", name: "HF_TOKEN" }],
        }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], {
          secrets: [
            { store: "wandb-team-secrets", name: "HF_TOKEN" },
            { envVar: "HF_TOKEN", name: "OTHER", store: "other-store" },
          ],
        }),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it("throws a typed validation error for invalid services", async () => {
      const client = createClient();

      await expect(client.run(["python"], { services: [{ port: 0 }] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { services: [{ port: 65536 }] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(client.run(["python"], { services: [{ port: 1.5 }] })).rejects.toThrow(
        CWSandboxValidationError,
      );
      await expect(
        client.run(["python"], { services: [{ port: 8000 }, { port: 8000 }] }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], { services: [{ name: "", port: 8000 }] }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], {
          services: [
            {
              endpoint: { auth: "open", kind: "https" },
              port: 8000,
            },
          ],
        }),
      ).rejects.toThrow(/Service.visibility must be public/);
      await expect(
        client.run(["python"], {
          services: [
            {
              endpoint: { auth: "open", kind: "https", requestTimeoutSeconds: 1.5 },
              port: 8000,
              visibility: "public",
            },
          ],
        }),
      ).rejects.toThrow(/requestTimeoutSeconds must be a non-negative integer/);
      await expect(
        client.run(["python"], {
          services: [
            {
              endpoint: { auth: "open", kind: "tls_passthrough" } as never,
              port: 8443,
              visibility: "public",
            },
          ],
        }),
      ).rejects.toThrow(/auth must be unset when kind is tls_passthrough/);
      await expect(
        client.run(["python"], {
          services: [
            {
              endpoint: { kind: "tls_passthrough" },
              port: 8443,
            },
          ],
        }),
      ).rejects.toThrow(/Service.visibility must be public/);
    });

    it("throws a typed validation error for invalid run timeouts", async () => {
      const client = createClient();

      await expect(client.run(["echo", "hello"], { timeoutMs: -1 })).rejects.toThrow(
        CWSandboxValidationError,
      );
    });

    it("rejects removed v1beta2 run keys before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);
      const removed = {
        ports: [8000],
        profileIds: ["profile-id"],
        profileNames: ["default"],
        s3Mount: { bucket: "b" },
        maxTimeoutSeconds: 30,
      };

      for (const [key, value] of Object.entries(removed)) {
        await expect(
          client.run(["python"], { [key]: value } as unknown as SandboxRunOptions),
        ).rejects.toThrow(new RegExp(`${key} is not supported in v1`));
      }

      await expect(
        client.run(["python"], {
          network: { egressMode: "deny" },
        } as unknown as SandboxRunOptions),
      ).rejects.toThrow(/egressMode is not supported in v1/);
      await expect(
        client.run(["python"], {
          network: { ingressMode: "public" },
        } as unknown as SandboxRunOptions),
      ).rejects.toThrow(/ingressMode is not supported in v1/);
      await expect(
        client.run(["python"], {
          network: { exposedPorts: [8000] },
        } as unknown as SandboxRunOptions),
      ).rejects.toThrow(/exposedPorts is not supported in v1/);

      expect(startCalls).toBe(0);
    });

    it("rejects dnsName egress grants before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.run(["python"], { network: { egress: [{ dnsName: "*" }] } }),
      ).rejects.toThrow(CWSandboxValidationError);
      await expect(
        client.run(["python"], {
          network: { denyEgress: true, egress: [{ dnsName: "pypi.org" }] },
        }),
      ).rejects.toThrow(/cannot be combined/);

      expect(startCalls).toBe(0);
    });

    it("throws a typed validation error for invalid max lifetime values", async () => {
      const client = createClient();

      await expect(
        client.run(["echo", "hello"], { maxLifetimeSeconds: Number.POSITIVE_INFINITY }),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it("accepts empty runtimeClass and workingDir and a custom seccompProfile", async () => {
      let startRequest: Parameters<SandboxTransport["start"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start(request) {
          startRequest = request;
          return { sandboxId: "sandbox-empty-fields", status: "running" };
        },
      };

      await createClient(transport).create({
        runtimeClass: "",
        securityContext: { seccompProfile: "localhost/profiles/audit.json" },
        waitUntilRunning: false,
        workingDir: "",
      });

      expect(startRequest).toMatchObject({
        runtimeClass: "",
        securityContext: { seccompProfile: "localhost/profiles/audit.json" },
        workingDir: "",
      });
    });

    it("rejects invalid runtimeClass, workingDir, and securityContext before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(client.create({ runtimeClass: " " })).rejects.toThrow(
        "runtimeClass must not be blank.",
      );
      await expect(client.create({ runtimeClass: 1 as never })).rejects.toThrow(
        "runtimeClass must be a string.",
      );
      await expect(client.create({ workingDir: " " })).rejects.toThrow(
        "workingDir must not be blank.",
      );
      await expect(client.create({ workingDir: false as never })).rejects.toThrow(
        "workingDir must be a string.",
      );
      await expect(client.create({ securityContext: { runAsUser: -1 } })).rejects.toThrow(
        "securityContext.runAsUser must be an unsigned 32-bit integer.",
      );
      await expect(client.create({ securityContext: { runAsGroup: 2 ** 32 } })).rejects.toThrow(
        "securityContext.runAsGroup must be an unsigned 32-bit integer.",
      );
      await expect(
        client.create({ securityContext: { privileged: "yes" } as never }),
      ).rejects.toThrow("securityContext.privileged must be a boolean.");
      await expect(client.create({ securityContext: { capabilitiesAdd: [""] } })).rejects.toThrow(
        "securityContext.capabilitiesAdd must not contain empty values",
      );
      await expect(
        client.create({ securityContext: { seccompProfile: 1 } as never }),
      ).rejects.toThrow("securityContext.seccompProfile must be a string.");
      await expect(client.create({ securityContext: null as never })).rejects.toThrow(
        "securityContext must be an object.",
      );
      expect(startCalls).toBe(0);
    });

    it("rejects malformed create imagePullCredentials before the transport", async () => {
      let startCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.create({
          imagePullCredentials: [{ name: "n", registry: "r", store: "s" }] as never,
        }),
      ).rejects.toThrow("imagePullCredentials must be an object");
      await expect(
        client.create({ imagePullCredentials: { name: "n", registry: " ", store: "s" } }),
      ).rejects.toThrow("imagePullCredentials.registry must be a non-empty string");
      await expect(
        client.create({
          imagePullCredentials: { field: 1, name: "n", registry: "r", store: "s" } as never,
        }),
      ).rejects.toThrow("imagePullCredentials.field must be a string");
      expect(startCalls).toBe(0);
    });

    it("passes runtimeClass, workingDir, and securityContext to the transport", async () => {
      let startRequest: Parameters<SandboxTransport["start"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start(request) {
          startRequest = request;
          return createFakeTransport().start(request);
        },
      };

      await createClient(transport).create({
        runtimeClass: "gvisor",
        securityContext: { runAsUser: 1000 },
        workingDir: "/tmp",
      });

      expect(startRequest).toMatchObject({
        runtimeClass: "gvisor",
        securityContext: { runAsUser: 1000 },
        workingDir: "/tmp",
      });
    });

    it("accepts boolean waitUntilRunning values and rejects non-booleans", async () => {
      const client = createClient();
      const invalidWaitUntilRunning = {
        waitUntilRunning: "yes",
      } as unknown as SandboxRunOptions;

      await expect(client.create({ waitUntilRunning: true })).resolves.toBeInstanceOf(Sandbox);
      await expect(client.create({ waitUntilRunning: false })).resolves.toBeInstanceOf(Sandbox);
      await expect(client.create(invalidWaitUntilRunning)).rejects.toThrow(
        CWSandboxValidationError,
      );
    });
  });

  describe("runFromTemplate", () => {
    const templateId = "11111111-1111-1111-1111-111111111111";

    it("starts from a template through startFromTemplate, not start", async () => {
      let startCalls = 0;
      let templateRequest: Parameters<SandboxTransport["startFromTemplate"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("start should not be called");
        },
        async startFromTemplate(request) {
          templateRequest = request;
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
      };

      const sandbox = await createClient(transport).runFromTemplate(templateId, {
        waitUntilRunning: false,
      });

      expect(sandbox.sandboxId).toBe("sandbox-from-template");
      expect(startCalls).toBe(0);
      expect(templateRequest).toMatchObject({ templateId });
      expect(templateRequest).not.toHaveProperty("waitUntilRunning");
      expect(templateRequest).not.toHaveProperty("command");
    });

    it("normalizes command onto the template transport request", async () => {
      let templateRequest: Parameters<SandboxTransport["startFromTemplate"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate(request) {
          templateRequest = request;
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
      };

      await createClient(transport).runFromTemplate(templateId, {
        command: ["/bin/sh", "-c", "echo ready"],
        containerImage: "python:3.11",
        waitUntilRunning: false,
      });

      expect(templateRequest).toMatchObject({
        command: ["/bin/sh", "-c", "echo ready"],
        containerImage: "python:3.11",
        templateId,
      });
    });

    it("rejects an empty templateId before the transport", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(client.runFromTemplate("")).rejects.toThrow(/templateId must not be empty/);
      await expect(client.runFromTemplate("   ")).rejects.toThrow(/templateId must not be empty/);
      expect(startFromTemplateCalls).toBe(0);
    });

    it("rejects container-field overlays without containerImage", async () => {
      const client = createClient();
      const message =
        "containerImage is required when overriding template container fields because container overrides replace the entire container list.";

      await expect(client.runFromTemplate(templateId, { command: ["/bin/sh"] })).rejects.toThrow(
        message,
      );
      await expect(
        client.runFromTemplate(templateId, { environmentVariables: { A: "1" } }),
      ).rejects.toThrow(message);
      await expect(
        client.runFromTemplate(templateId, { mountedFiles: { "/tmp/a": "x" } }),
      ).rejects.toThrow(message);
    });

    it("treats empty environmentVariables as inherit without containerImage", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
      };

      await createClient(transport).runFromTemplate(templateId, {
        environmentVariables: {},
        waitUntilRunning: false,
      });

      expect(startFromTemplateCalls).toBe(1);
    });

    it("rejects null environmentVariables with CWSandboxValidationError", async () => {
      const client = createClient();

      await expect(
        client.runFromTemplate(templateId, { environmentVariables: null } as never),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it("rejects a blank containerImage", async () => {
      const client = createClient();

      await expect(client.runFromTemplate(templateId, { containerImage: "  " })).rejects.toThrow(
        /containerImage must not be empty/,
      );
    });

    it("rejects an empty command when containerImage is set", async () => {
      const client = createClient();

      await expect(
        client.runFromTemplate(templateId, { command: [], containerImage: "python:3.11" }),
      ).rejects.toThrow(CWSandboxValidationError);
    });

    it("rejects imagePullCredentials on template options", async () => {
      const client = createClient();

      await expect(
        client.runFromTemplate(templateId, { imagePullCredentials: {} } as never),
      ).rejects.toThrow("imagePullCredentials is not supported with template sandboxes.");
    });

    it("rejects create-only container settings on template options", async () => {
      const client = createClient();

      for (const key of ["runtimeClass", "securityContext", "workingDir"]) {
        await expect(
          client.runFromTemplate(templateId, {
            [key]: key === "securityContext" ? {} : "x",
          } as never),
        ).rejects.toThrow(`${key} is not supported with template sandboxes.`);
      }
    });

    it("rejects objectStorageAccess on template options", async () => {
      const client = createClient();

      await expect(
        client.runFromTemplate(templateId, {
          objectStorageAccess: { buckets: ["bucket-a"], permission: "read" },
        } as never),
      ).rejects.toThrow("objectStorageAccess is not supported with template sandboxes.");
    });

    it("stops the accepted sandbox when readiness wait fails and stop succeeds", async () => {
      let stopCalls = 0;
      const getStatuses: string[] = [];
      const base = createFakeTransport(["failed", "running"]);
      const transport: SandboxTransport = {
        ...base,
        async startFromTemplate() {
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async get(request) {
          const result = await base.get(request);
          getStatuses.push(result.status);
          return result;
        },
        async stop(request) {
          stopCalls += 1;
          await base.stop(request);
        },
      };

      await expect(createClient(transport).runFromTemplate(templateId)).rejects.toBeInstanceOf(
        CWSandboxFailedError,
      );
      expect(stopCalls).toBe(1);
      expect(getStatuses).toEqual(["failed", "running", "terminated"]);
    });

    it("rethrows the readiness error when cleanup stop also fails", async () => {
      const readinessError = new Error("readiness failed");
      const stopError = new Error("stop failed");
      let getCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(["running"]),
        async startFromTemplate() {
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async get() {
          getCalls += 1;
          if (getCalls === 1) {
            throw readinessError;
          }
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
        async stop() {
          throw stopError;
        },
      };

      let thrown: unknown;
      try {
        await createClient(transport).runFromTemplate(templateId);
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(readinessError);
      expect(thrown).not.toBe(stopError);
      expect((thrown as { constructor: { name: string } }).constructor.name).not.toBe(
        "SuppressedError",
      );
    });

    it("returns ownership after accept when waitUntilRunning is false", async () => {
      let getCalls = 0;
      let stopCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(["creating"]),
        async startFromTemplate() {
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async get() {
          getCalls += 1;
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async stop() {
          stopCalls += 1;
        },
      };

      const sandbox = await createClient(transport).runFromTemplate(templateId, {
        waitUntilRunning: false,
      });

      expect(sandbox.sandboxId).toBe("sandbox-from-template");
      expect(getCalls).toBe(0);
      expect(stopCalls).toBe(0);
    });

    it.each(["maxTimeoutSeconds", "ports", "profileIds", "profileNames", "s3Mount"] as const)(
      "rejects removed create key %s before the transport",
      async (key) => {
        let startFromTemplateCalls = 0;
        const transport: SandboxTransport = {
          ...createFakeTransport(),
          async startFromTemplate() {
            startFromTemplateCalls += 1;
            throw new Error("transport should not be called");
          },
        };

        await expect(
          createClient(transport).runFromTemplate(templateId, { [key]: 1 } as never),
        ).rejects.toThrow(CWSandboxValidationError);
        expect(startFromTemplateCalls).toBe(0);
      },
    );

    it.each([
      ["annotations", 1],
      ["annotations", "x"],
      ["annotations", null],
      ["annotations", []],
      ["environmentVariables", 1],
      ["environmentVariables", "x"],
      ["environmentVariables", null],
      ["environmentVariables", []],
      ["fileSystemSnapshot", 1],
      ["fileSystemSnapshot", "x"],
      ["fileSystemSnapshot", null],
      ["fileSystemSnapshot", []],
      ["network", 1],
      ["network", "x"],
      ["network", null],
      ["network", []],
      ["resources", 1],
      ["resources", "x"],
      ["resources", null],
      ["resources", []],
      ["options", 1],
      ["options", "x"],
      ["options", null],
      ["options", []],
    ] as const)("rejects non-record %s before the transport", async (field, value) => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const options = field === "options" ? value : { [field]: value };

      await expect(
        createClient(transport).runFromTemplate(templateId, options as never),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startFromTemplateCalls).toBe(0);
    });

    it.each([
      ["command", 1],
      ["command", "echo"],
      ["command", null],
      ["command", {}],
      ["secrets", 1],
      ["secrets", "x"],
      ["secrets", null],
      ["secrets", {}],
      ["services", 1],
      ["services", "x"],
      ["services", null],
      ["services", {}],
      ["tags", 1],
      ["tags", "x"],
      ["tags", null],
      ["tags", {}],
      ["runnerIds", 1],
      ["runnerIds", "x"],
      ["runnerIds", null],
      ["runnerIds", {}],
      ["volumes", 1],
      ["volumes", "x"],
      ["volumes", null],
      ["volumes", {}],
    ] as const)("rejects non-array %s before the transport", async (field, value) => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };

      await expect(
        createClient(transport).runFromTemplate(templateId, { [field]: value } as never),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startFromTemplateCalls).toBe(0);
    });

    it.each([
      { mountedFiles: 1 },
      { mountedFiles: "x" },
      { mountedFiles: null },
      { services: [null] },
      { volumes: [null] },
      { mountedFiles: [null] },
      { mountedFiles: { "/tmp/a": 1 } },
      { resources: { requests: null, limits: { cpu: "1" } } },
      { resources: { requests: { cpu: "1" }, limits: null } },
      { environmentVariables: { A: 1 } },
      { fileSystemSnapshot: {} },
      { mountedFiles: [{}] },
      { resources: { cpu: 1 } },
      { services: [{ port: 80, name: 1 }] },
      { services: [{ port: 80, protocol: 1 }] },
      { services: [{ port: 80, endpoint: null }] },
      { services: [{ port: 80, endpoint: { kind: 1, auth: "open" } }] },
      { services: [{ port: 80, endpoint: { kind: "https", auth: 1 } }] },
      {
        services: [
          { port: 80, endpoint: { kind: "https", auth: "open", requestTimeoutSeconds: "x" } },
        ],
      },
      { secrets: [{ store: "s", name: "n", field: 1 }] },
      { network: new Date() },
    ])("rejects malformed template option %j before the transport", async (options) => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };

      await expect(
        createClient(transport).runFromTemplate(templateId, options as never),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startFromTemplateCalls).toBe(0);
    });

    it("reports a shape error for malformed secrets without containerImage", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };

      await expect(
        createClient(transport).runFromTemplate(templateId, { secrets: null } as never),
      ).rejects.toThrow(/secrets must be an array/);
      expect(startFromTemplateCalls).toBe(0);
    });

    it("reports a shape error for malformed volumes without containerImage", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };

      await expect(
        createClient(transport).runFromTemplate(templateId, { volumes: null } as never),
      ).rejects.toThrow(/volumes must be an array/);
      expect(startFromTemplateCalls).toBe(0);
    });

    it("rejects a Date as top-level options before the transport", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          throw new Error("transport should not be called");
        },
      };

      await expect(
        createClient(transport).runFromTemplate(templateId, new Date() as never),
      ).rejects.toThrow(CWSandboxValidationError);
      expect(startFromTemplateCalls).toBe(0);
    });

    it("accepts a null-prototype options object", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
      };
      const options = Object.create(null) as Record<string, unknown>;
      options["waitUntilRunning"] = false;

      await expect(
        createClient(transport).runFromTemplate(templateId, options as never),
      ).resolves.toMatchObject({ sandboxId: "sandbox-from-template" });
      expect(startFromTemplateCalls).toBe(1);
    });

    it("accepts null-prototype annotations", async () => {
      let startFromTemplateCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromTemplate() {
          startFromTemplateCalls += 1;
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
      };
      const annotations = Object.create(null) as Record<string, string>;
      annotations["team"] = "platform";

      await expect(
        createClient(transport).runFromTemplate(templateId, {
          annotations,
          waitUntilRunning: false,
        }),
      ).resolves.toMatchObject({ sandboxId: "sandbox-from-template" });
      expect(startFromTemplateCalls).toBe(1);
    });
  });

  describe("runFromFile", () => {
    const compose = new TextEncoder().encode("services:\n  main:\n    image: python:3.11\n  \n");

    it("starts through startFromFile, not start or startFromTemplate", async () => {
      let startCalls = 0;
      let templateCalls = 0;
      let fileRequest: Parameters<SandboxTransport["startFromFile"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start() {
          startCalls += 1;
          throw new Error("start should not be called");
        },
        async startFromTemplate() {
          templateCalls += 1;
          throw new Error("startFromTemplate should not be called");
        },
        async startFromFile(request) {
          fileRequest = request;
          return { sandboxId: "sandbox-from-file", status: "running" };
        },
      };

      const sandbox = await createClient(transport).runFromFile(compose, {
        defaultResources: {
          limits: { cpu: "1", memory: "256Mi" },
          requests: { cpu: "1", memory: "256Mi" },
        },
        imageOverrides: { api: "python:3.12" },
        primaryService: "main",
        runnerIds: ["runner-1"],
        tags: ["from-file"],
        waitUntilRunning: false,
      });

      expect(sandbox.sandboxId).toBe("sandbox-from-file");
      expect(startCalls).toBe(0);
      expect(templateCalls).toBe(0);
      expect(fileRequest).toMatchObject({
        contents: compose,
        fileType: "compose",
        imageOverrides: { api: "python:3.12" },
        primaryService: "main",
        runnerIds: ["runner-1"],
        tags: ["from-file"],
      });
      expect(fileRequest).not.toHaveProperty("waitUntilRunning");
      expect(fileRequest?.defaultResources).toEqual({
        limits: { cpu: "1", memory: "256Mi" },
        requests: { cpu: "1", memory: "256Mi" },
      });
    });

    it("sends raw bytes without normalizing whitespace", async () => {
      let fileRequest: Parameters<SandboxTransport["startFromFile"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile(request) {
          fileRequest = request;
          return { sandboxId: "sandbox-from-file", status: "running" };
        },
      };

      await createClient(transport).runFromFile(compose, {
        primaryService: "main",
        waitUntilRunning: false,
      });

      expect(fileRequest?.contents).toEqual(compose);
    });

    it("treats a string as a filesystem path", async () => {
      const directory = await mkdtemp(join(tmpdir(), "cwsandbox-from-file-"));
      const path = join(directory, "compose.yaml");
      let fileRequest: Parameters<SandboxTransport["startFromFile"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile(request) {
          fileRequest = request;
          return { sandboxId: "sandbox-from-file", status: "running" };
        },
      };

      try {
        await writeFile(path, compose);
        await createClient(transport).runFromFile(path, {
          primaryService: "main",
          waitUntilRunning: false,
        });
        expect(fileRequest?.contents).toEqual(compose);
      } finally {
        await rm(directory, { force: true, recursive: true });
      }
    });

    it("maps tags and network onto the transport request", async () => {
      let fileRequest: Parameters<SandboxTransport["startFromFile"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile(request) {
          fileRequest = request;
          return { sandboxId: "sandbox-from-file", status: "running" };
        },
      };

      await createClient(transport).runFromFile(compose, {
        network: { denyEgress: true },
        primaryService: "main",
        tags: ["from-file"],
        waitUntilRunning: false,
      });

      expect(fileRequest).toMatchObject({
        network: { denyEgress: true },
        tags: ["from-file"],
      });
    });

    it("rejects an empty primaryService before the transport", async () => {
      let startFromFileCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile() {
          startFromFileCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(client.runFromFile(compose, { primaryService: "" })).rejects.toThrow(
        /primaryService must not be empty/,
      );
      await expect(client.runFromFile(compose, { primaryService: "   " })).rejects.toThrow(
        /primaryService must not be empty/,
      );
      await expect(client.runFromFile(compose, { control: "platform" })).rejects.toThrow(
        /primaryService must not be empty/,
      );
      expect(startFromFileCalls).toBe(0);
    });

    it("passes container engine control and image pull credentials to the transport", async () => {
      let fileRequest: Parameters<SandboxTransport["startFromFile"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile(request) {
          fileRequest = request;
          return { control: "container_engine", sandboxId: "sandbox-engine", status: "running" };
        },
      };
      const imagePullCredentials = [
        { name: "ghcr-creds", registry: "ghcr.io", store: "wandb" },
      ] as const;

      const sandbox = await createClient(transport).runFromFile(compose, {
        control: "container_engine",
        imagePullCredentials,
        waitUntilRunning: false,
      });

      expect(fileRequest).toMatchObject({ control: "container_engine", imagePullCredentials });
      expect(fileRequest).not.toHaveProperty("primaryService");
      expect(sandbox.control).toBe("container_engine");
    });

    it("rejects an unknown control before the transport", async () => {
      const client = createClient();

      await expect(
        client.runFromFile(compose, { control: "docker" as never, primaryService: "main" }),
      ).rejects.toThrow(/control must be/);
    });

    it("rejects malformed image pull credentials before the transport", async () => {
      const client = createClient();
      const credential = { name: "ghcr-creds", registry: "ghcr.io", store: "wandb" };

      await expect(
        client.runFromFile(compose, {
          control: "container_engine",
          imagePullCredentials: credential as never,
        }),
      ).rejects.toThrow(/imagePullCredentials must be an array/);
      await expect(
        client.runFromFile(compose, {
          control: "container_engine",
          imagePullCredentials: [{ ...credential, registry: "" }],
        }),
      ).rejects.toThrow(/imagePullCredentials\[0\]\.registry must be a non-empty string/);
      await expect(
        client.runFromFile(compose, {
          control: "container_engine",
          imagePullCredentials: [{ ...credential, field: 1 as never }],
        }),
      ).rejects.toThrow(/imagePullCredentials\[0\]\.field must be a string/);
    });

    it("rejects GPU on defaultResources", async () => {
      const client = createClient();

      await expect(
        client.runFromFile(compose, {
          defaultResources: { gpu: { count: 1 } } as never,
          primaryService: "main",
        }),
      ).rejects.toThrow(/defaultResources must not set GPU/);
    });

    it("rejects contents over 256 KiB", async () => {
      const client = createClient();
      const oversized = new Uint8Array(256 * 1024 + 1);

      await expect(client.runFromFile(oversized, { primaryService: "main" })).rejects.toThrow(
        /256 KiB/,
      );
    });

    it("wraps a missing contents path as a CWSandboxError before the transport", async () => {
      let startFromFileCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile() {
          startFromFileCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.runFromFile("/definitely-missing-compose.yaml", { primaryService: "main" }),
      ).rejects.toSatisfy((error: unknown) => {
        return (
          error instanceof CWSandboxValidationError &&
          isCWSandboxError(error) &&
          error.code === "validation_error" &&
          (error.cause as NodeJS.ErrnoException | undefined)?.code === "ENOENT"
        );
      });
      expect(startFromFileCalls).toBe(0);
    });

    it("rejects volumes and other create-only fields before the transport", async () => {
      let startFromFileCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile() {
          startFromFileCalls += 1;
          throw new Error("transport should not be called");
        },
      };
      const client = createClient(transport);

      await expect(
        client.runFromFile(compose, {
          primaryService: "main",
          volumes: [{ mountPath: "/workspace", name: "workspace" }],
        } as never),
      ).rejects.toThrow(/volumes is not supported with from-file sandboxes/);
      await expect(
        client.runFromFile(compose, {
          buildContexts: { main: new Uint8Array() },
          primaryService: "main",
        } as never),
      ).rejects.toThrow(/buildContexts is not supported with from-file sandboxes/);
      await expect(
        client.runFromFile(compose, {
          primaryService: "main",
          services: [{ port: 8080 }],
        } as never),
      ).rejects.toThrow(/services is not supported with from-file sandboxes/);
      expect(startFromFileCalls).toBe(0);
    });

    it("defaults fileType to compose", async () => {
      let fileRequest: Parameters<SandboxTransport["startFromFile"]>[0] | undefined;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async startFromFile(request) {
          fileRequest = request;
          return { sandboxId: "sandbox-from-file", status: "running" };
        },
      };

      await createClient(transport).runFromFile(compose, {
        fileType: "compose",
        primaryService: "main",
        waitUntilRunning: false,
      });

      expect(fileRequest?.fileType).toBe("compose");
    });

    it("stops the accepted sandbox when readiness wait fails and stop succeeds", async () => {
      let stopCalls = 0;
      const getStatuses: string[] = [];
      const base = createFakeTransport(["failed", "running"]);
      const transport: SandboxTransport = {
        ...base,
        async startFromFile() {
          return { sandboxId: "sandbox-from-file", status: "creating" };
        },
        async get(request) {
          const result = await base.get(request);
          getStatuses.push(result.status);
          return result;
        },
        async stop(request) {
          stopCalls += 1;
          await base.stop(request);
        },
      };

      await expect(
        createClient(transport).runFromFile(compose, { primaryService: "main" }),
      ).rejects.toBeInstanceOf(CWSandboxFailedError);
      expect(stopCalls).toBe(1);
      expect(getStatuses).toEqual(["failed", "running", "terminated"]);
    });

    it("rethrows the readiness error when cleanup stop also fails", async () => {
      const readinessError = new Error("readiness failed");
      const stopError = new Error("stop failed");
      let getCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(["running"]),
        async startFromFile() {
          return { sandboxId: "sandbox-from-file", status: "creating" };
        },
        async get() {
          getCalls += 1;
          if (getCalls === 1) {
            throw readinessError;
          }
          return { sandboxId: "sandbox-from-file", status: "running" };
        },
        async stop() {
          throw stopError;
        },
      };

      let thrown: unknown;
      try {
        await createClient(transport).runFromFile(compose, { primaryService: "main" });
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(readinessError);
      expect(thrown).not.toBe(stopError);
      expect((thrown as { constructor: { name: string } }).constructor.name).not.toBe(
        "SuppressedError",
      );
    });

    it("returns ownership after accept when waitUntilRunning is false", async () => {
      let getCalls = 0;
      let stopCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(["creating"]),
        async startFromFile() {
          return { sandboxId: "sandbox-from-file", status: "creating" };
        },
        async get() {
          getCalls += 1;
          return { sandboxId: "sandbox-from-file", status: "creating" };
        },
        async stop() {
          stopCalls += 1;
        },
      };

      const sandbox = await createClient(transport).runFromFile(compose, {
        primaryService: "main",
        waitUntilRunning: false,
      });

      expect(sandbox.sandboxId).toBe("sandbox-from-file");
      expect(getCalls).toBe(0);
      expect(stopCalls).toBe(0);
    });
  });

  describe("withSandbox", () => {
    it("runs callback-first withSandbox with default keep-alive and cleanup", async () => {
      const events: string[] = [];
      const statuses = ["creating", "running"] as const;
      let getCalls = 0;
      let stopped = false;
      const transport: SandboxTransport = {
        ...createFakeTransport(),
        async start(request) {
          events.push(`start:${request.command?.[0]}`);
          return {
            sandboxId: "sandbox-for-keepalive",
            status: "creating",
          };
        },
        async get(request) {
          if (stopped) {
            events.push("get:terminated");
            return {
              sandboxId: request.sandboxId,
              status: "terminated",
            };
          }

          const status = statuses[getCalls] ?? "running";
          getCalls += 1;
          events.push(`get:${status}`);
          return {
            sandboxId: request.sandboxId,
            status,
          };
        },
        async stop(request) {
          stopped = true;
          events.push(`stop:${request.sandboxId}`);
        },
      };
      const client = createClient(transport);

      const result = await client.withSandbox(async (sandbox) => {
        events.push("callback");
        expect(sandbox.sandboxId).toBe("sandbox-for-keepalive");
        return "callback-result";
      });

      expect(result).toBe("callback-result");
      expect(events).toEqual([
        "start:/bin/sh",
        "get:creating",
        "get:running",
        "callback",
        "get:running",
        "stop:sandbox-for-keepalive",
        "get:terminated",
      ]);
    });

    it("returns the result from withSandbox and stops the sandbox", async () => {
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient(transport);
      const command: string[] = ["echo", "hello"];

      const result = await client.withSandbox(command, async (sandbox) => {
        expect(sandbox.sandboxId).toBe("sandbox-for-echo");
        return "callback-result";
      });

      expect(result).toBe("callback-result");
      expect(stoppedSandboxIds).toEqual(["sandbox-for-echo"]);
    });

    it("can skip readiness waiting in callback-first withSandbox", async () => {
      let getCalls = 0;
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient({
        ...transport,
        async get(request) {
          getCalls += 1;
          return transport.get(request);
        },
      });

      const result = await client.withSandbox(
        (sandbox) => {
          expect(sandbox.sandboxId).toBe("sandbox-for-/bin/sh");
          return "callback-result";
        },
        { waitUntilRunning: false },
      );

      expect(result).toBe("callback-result");
      // Creation skipped readiness gets; stop() still preflights and waits for terminal.
      expect(getCalls).toBe(2);
      expect(stoppedSandboxIds).toEqual(["sandbox-for-/bin/sh"]);
    });

    it("stops the sandbox and preserves callback errors from withSandbox", async () => {
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient(transport);
      const error = new Error("callback failed");

      await expect(
        client.withSandbox(["echo", "hello"], () => {
          throw error;
        }),
      ).rejects.toBe(error);

      expect(stoppedSandboxIds).toEqual(["sandbox-for-echo"]);
    });

    it("rejects with the stop error when withSandbox cleanup fails after callback success", async () => {
      const stopError = new Error("stop failed");
      const client = createClient({
        ...createFakeTransport(),
        async stop() {
          throw stopError;
        },
      });

      await expect(client.withSandbox(["echo", "hello"], () => "callback-result")).rejects.toBe(
        stopError,
      );
    });

    it("preserves callback errors when withSandbox cleanup also fails", async () => {
      const callbackError = new Error("callback failed");
      const stopError = new Error("stop failed");
      const client = createClient({
        ...createFakeTransport(),
        async stop() {
          throw stopError;
        },
      });

      await expect(
        client.withSandbox(["echo", "hello"], () => {
          throw callbackError;
        }),
      ).rejects.toBe(callbackError);
    });

    it("stops the sandbox and skips the callback when withSandbox readiness fails", async () => {
      const stoppedSandboxIds: string[] = [];
      // Not a real backend sequence: `failed` is terminal. The cleanup stop's
      // status check sees `running` only so that a stop RPC proves cleanup ran.
      const base = createFakeTransport(["failed", "running"]);
      const callback = vi.fn<() => void>();
      const transport: SandboxTransport = {
        ...base,
        async stop(request) {
          stoppedSandboxIds.push(request.sandboxId);
          await base.stop(request);
        },
      };

      await expect(
        createClient(transport).withSandbox(["echo", "hello"], callback),
      ).rejects.toBeInstanceOf(CWSandboxFailedError);
      expect(callback).not.toHaveBeenCalled();
      expect(stoppedSandboxIds).toEqual(["sandbox-for-echo"]);
    });

    it("throws a typed validation error for empty withSandbox commands", async () => {
      const client = createClient();

      await expect(client.withSandbox([], () => undefined)).rejects.toThrow(
        CWSandboxValidationError,
      );
    });
  });

  describe("withSandboxFromTemplate", () => {
    const templateId = "11111111-1111-1111-1111-111111111111";

    it.each([null, new Date(), []] as const)(
      "rejects non-record options %s before the transport",
      async (options) => {
        let startFromTemplateCalls = 0;
        let callbackCalled = false;
        const transport: SandboxTransport = {
          ...createFakeTransport(),
          async startFromTemplate() {
            startFromTemplateCalls += 1;
            throw new Error("transport should not be called");
          },
        };

        await expect(
          createClient(transport).withSandboxFromTemplate(
            templateId,
            () => {
              callbackCalled = true;
              return "unused";
            },
            options as never,
          ),
        ).rejects.toThrow(CWSandboxValidationError);
        expect(startFromTemplateCalls).toBe(0);
        expect(callbackCalled).toBe(false);
      },
    );

    it("stops the sandbox after the callback", async () => {
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient(transport);

      const result = await client.withSandboxFromTemplate(templateId, async (sandbox) => {
        expect(sandbox.sandboxId).toBe(`sandbox-for-template-${templateId}`);
        return "from-template";
      });

      expect(result).toBe("from-template");
      expect(stoppedSandboxIds).toEqual([`sandbox-for-template-${templateId}`]);
    });

    it("stops the sandbox and preserves callback errors", async () => {
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient(transport);
      const error = new Error("callback failed");

      await expect(
        client.withSandboxFromTemplate(templateId, () => {
          throw error;
        }),
      ).rejects.toBe(error);

      expect(stoppedSandboxIds).toEqual([`sandbox-for-template-${templateId}`]);
    });

    it("stops the accepted sandbox when readiness wait fails and does not run the callback", async () => {
      let callbackCalled = false;
      let stopCalls = 0;
      const getStatuses: string[] = [];
      const base = createFakeTransport(["failed", "running"]);
      const transport: SandboxTransport = {
        ...base,
        async startFromTemplate() {
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async get(request) {
          const result = await base.get(request);
          getStatuses.push(result.status);
          return result;
        },
        async stop(request) {
          stopCalls += 1;
          await base.stop(request);
        },
      };

      await expect(
        createClient(transport).withSandboxFromTemplate(templateId, () => {
          callbackCalled = true;
          return "unused";
        }),
      ).rejects.toBeInstanceOf(CWSandboxFailedError);
      expect(callbackCalled).toBe(false);
      expect(stopCalls).toBe(1);
      expect(getStatuses).toEqual(["failed", "running", "terminated"]);
    });

    it("rethrows the readiness error when withSandboxFromTemplate cleanup also fails", async () => {
      const readinessError = new Error("readiness failed");
      const stopError = new Error("stop failed");
      let getCalls = 0;
      const transport: SandboxTransport = {
        ...createFakeTransport(["running"]),
        async startFromTemplate() {
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async get() {
          getCalls += 1;
          if (getCalls === 1) {
            throw readinessError;
          }
          return { sandboxId: "sandbox-from-template", status: "running" };
        },
        async stop() {
          throw stopError;
        },
      };

      let thrown: unknown;
      try {
        await createClient(transport).withSandboxFromTemplate(templateId, () => "unused");
      } catch (error) {
        thrown = error;
      }

      expect(thrown).toBe(readinessError);
      expect(thrown).not.toBe(stopError);
      expect((thrown as { constructor: { name: string } }).constructor.name).not.toBe(
        "SuppressedError",
      );
    });

    it("skips readiness wait when waitUntilRunning is false", async () => {
      let getCalls = 0;
      let getCallsBeforeCallback = 0;
      const base = createFakeTransport(["creating"]);
      const transport: SandboxTransport = {
        ...base,
        async startFromTemplate() {
          return { sandboxId: "sandbox-from-template", status: "creating" };
        },
        async get(request) {
          getCalls += 1;
          return base.get(request);
        },
      };

      const result = await createClient(transport).withSandboxFromTemplate(
        templateId,
        async (sandbox) => {
          getCallsBeforeCallback = getCalls;
          return sandbox.sandboxId;
        },
        { waitUntilRunning: false },
      );

      expect(result).toBe("sandbox-from-template");
      expect(getCallsBeforeCallback).toBe(0);
    });
  });

  describe("withSandboxFromFile", () => {
    const compose = new TextEncoder().encode("services:\n  main:\n    image: python:3.11\n");

    it.each([null, new Date(), []] as const)(
      "rejects non-record options %s before the transport",
      async (options) => {
        let startFromFileCalls = 0;
        let callbackCalled = false;
        const transport: SandboxTransport = {
          ...createFakeTransport(),
          async startFromFile() {
            startFromFileCalls += 1;
            throw new Error("transport should not be called");
          },
        };

        await expect(
          createClient(transport).withSandboxFromFile(
            compose,
            () => {
              callbackCalled = true;
              return "unused";
            },
            options as never,
          ),
        ).rejects.toThrow(CWSandboxValidationError);
        expect(startFromFileCalls).toBe(0);
        expect(callbackCalled).toBe(false);
      },
    );

    it("stops the sandbox after the callback", async () => {
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient(transport);

      const result = await client.withSandboxFromFile(
        compose,
        async (sandbox) => {
          expect(sandbox.sandboxId).toBe("sandbox-from-file");
          return "from-file";
        },
        { primaryService: "main" },
      );

      expect(result).toBe("from-file");
      expect(stoppedSandboxIds).toEqual(["sandbox-from-file"]);
    });

    it("stops the sandbox and preserves callback errors", async () => {
      const { stoppedSandboxIds, transport } = createTrackingTransport();
      const client = createClient(transport);
      const error = new Error("callback failed");

      await expect(
        client.withSandboxFromFile(
          compose,
          () => {
            throw error;
          },
          { primaryService: "main" },
        ),
      ).rejects.toBe(error);

      expect(stoppedSandboxIds).toEqual(["sandbox-from-file"]);
    });

    it("stops the accepted sandbox when readiness wait fails and does not run the callback", async () => {
      let callbackCalled = false;
      let stopCalls = 0;
      const getStatuses: string[] = [];
      const base = createFakeTransport(["failed", "running"]);
      const transport: SandboxTransport = {
        ...base,
        async startFromFile() {
          return { sandboxId: "sandbox-from-file", status: "creating" };
        },
        async get(request) {
          const result = await base.get(request);
          getStatuses.push(result.status);
          return result;
        },
        async stop(request) {
          stopCalls += 1;
          await base.stop(request);
        },
      };

      await expect(
        createClient(transport).withSandboxFromFile(
          compose,
          () => {
            callbackCalled = true;
            return "unused";
          },
          { primaryService: "main" },
        ),
      ).rejects.toBeInstanceOf(CWSandboxFailedError);
      expect(callbackCalled).toBe(false);
      expect(stopCalls).toBe(1);
      expect(getStatuses).toEqual(["failed", "running", "terminated"]);
    });

    it("skips readiness wait when waitUntilRunning is false", async () => {
      let getCalls = 0;
      let getCallsBeforeCallback = 0;
      const base = createFakeTransport(["creating"]);
      const transport: SandboxTransport = {
        ...base,
        async startFromFile() {
          return { sandboxId: "sandbox-from-file", status: "creating" };
        },
        async get(request) {
          getCalls += 1;
          return base.get(request);
        },
      };

      const result = await createClient(transport).withSandboxFromFile(
        compose,
        async (sandbox) => {
          getCallsBeforeCallback = getCalls;
          return sandbox.sandboxId;
        },
        { primaryService: "main", waitUntilRunning: false },
      );

      expect(result).toBe("sandbox-from-file");
      expect(getCallsBeforeCallback).toBe(0);
    });
  });
});
