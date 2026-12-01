// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import { SandboxClient } from "./client.js";
import type {
  ListSandboxesOptions,
  LogEntryStream,
  LogRawStream,
  LogStream,
  ProcessResult,
  PurgeOptions,
  RequestOptions,
} from "./index.js";
import {
  createCommandProcess,
  createFakeFileAdapter,
  createFakeNetworkConfig,
  createFakeRunner,
  createFakeSnapshot,
  createFakeVolume,
  createLogStream,
  createProcessResult,
  createTerminalSession,
} from "./test/helpers.js";
import type { SandboxTransport } from "./transport.js";
import type {
  ReadFileRequest,
  ReadFileResult,
  WriteFileRequest,
} from "./transport/file-adapter.js";
import type {
  CreateNetworkConfigRequest,
  DeleteNetworkConfigRequest,
  DeleteSandboxRequest,
  ExecRequest,
  GetBuildLogsRequest,
  GetNetworkConfigRequest,
  GetRunnerRequest,
  GetSandboxRequest,
  ListNetworkConfigsRequest,
  ListRunnersRequest,
  StartCommandRequest,
  StartShellRequest,
  StartSandboxFromFileRequest,
  StartSandboxFromTemplateRequest,
  StartSandboxRequest,
  StopSandboxRequest,
  StreamLogsRequest,
  UpdateNetworkConfigRequest,
  CreateVolumeRequest,
  DeleteVolumeRequest,
  GetVolumeRequest,
  ListVolumesRequest,
  UpdateSnapshotBucketConfigRequest,
  UpdateVolumeRequest,
  ValidateVolumeRequest,
} from "./transport/types.js";

interface AdapterCalls {
  readonly readFile: ReadFileRequest[];
  readonly writeFile: WriteFileRequest[];
}

interface TransportCalls {
  readonly createNetworkConfig: CreateNetworkConfigRequest[];
  readonly delete: DeleteSandboxRequest[];
  readonly deleteNetworkConfig: DeleteNetworkConfigRequest[];
  readonly getNetworkConfig: GetNetworkConfigRequest[];
  readonly getRunner: GetRunnerRequest[];
  readonly getSnapshotBucketConfig: RequestOptions[];
  readonly updateSnapshotBucketConfig: UpdateSnapshotBucketConfigRequest[];
  readonly listNetworkConfigs: ListNetworkConfigsRequest[];
  readonly listRunners: ListRunnersRequest[];
  readonly updateNetworkConfig: UpdateNetworkConfigRequest[];
  readonly createVolume: CreateVolumeRequest[];
  readonly deleteVolume: DeleteVolumeRequest[];
  readonly getVolume: GetVolumeRequest[];
  readonly listVolumes: ListVolumesRequest[];
  readonly updateVolume: UpdateVolumeRequest[];
  readonly validateVolume: ValidateVolumeRequest[];
  readonly exec: ExecRequest[];
  readonly get: GetSandboxRequest[];
  readonly getBuildLogs: GetBuildLogsRequest[];
  readonly list: ListSandboxesOptions[];
  readonly purge: PurgeOptions[];
  readonly start: StartSandboxRequest[];
  readonly startFromFile: StartSandboxFromFileRequest[];
  readonly startFromTemplate: StartSandboxFromTemplateRequest[];
  readonly startCommand: StartCommandRequest[];
  readonly startShell: StartShellRequest[];
  readonly stop: StopSandboxRequest[];
  readonly streamLogs: StreamLogsRequest[];
}

describe("SandboxTransport contract", () => {
  it("normalizes client requests before calling the transport", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });

    const sandbox = await client.run(["echo", "hello"], {
      tags: ["contract-test"],
      timeoutMs: 123,
      waitUntilRunning: false,
    });
    await client.fromId("existing-sandbox", { timeoutMs: 456 });
    await client.list({ pageSize: 5, tags: ["contract-test"] });
    await client.delete("delete-me", { timeoutMs: 789 });

    expect(expectSingle(calls.start)).toMatchObject({
      command: ["echo", "hello"],
      tags: ["contract-test"],
      timeoutMs: 123,
    });
    expect(expectSingle(calls.start)).not.toHaveProperty("waitUntilRunning");
    expect(sandbox.sandboxId).toBe("sandbox-for-echo");
    expect(expectSingle(calls.get)).toMatchObject({
      sandboxId: "existing-sandbox",
      timeoutMs: 456,
    });
    expect(expectSingle(calls.list)).toMatchObject({
      pageSize: 5,
      tags: ["contract-test"],
    });
    expect(expectSingle(calls.delete)).toMatchObject({
      sandboxId: "delete-me",
      timeoutMs: 789,
    });
  });

  it("routes purge to the transport with the caller's selector", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });

    await expect(
      client.purge({ dryRun: true, tags: ["contract-test"], timeoutMs: 321 }),
    ).resolves.toEqual({ failedSandboxIds: [], purgeCount: 2, retryableFailedSandboxIds: [] });

    expect(expectSingle(calls.purge)).toEqual({
      dryRun: true,
      tags: ["contract-test"],
      timeoutMs: 321,
    });
    expect(calls.delete).toEqual([]);
    expect(calls.stop).toEqual([]);
  });

  it("routes runFromTemplate through startFromTemplate with a normalized command", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });
    const templateId = "11111111-1111-1111-1111-111111111111";

    const sandbox = await client.runFromTemplate(templateId, {
      command: ["/bin/sh", "-c", "echo ready"],
      containerImage: "python:3.11",
      waitUntilRunning: false,
    });

    expect(calls.start).toEqual([]);
    expect(expectSingle(calls.startFromTemplate)).toMatchObject({
      command: ["/bin/sh", "-c", "echo ready"],
      containerImage: "python:3.11",
      templateId,
    });
    expect(expectSingle(calls.startFromTemplate)).not.toHaveProperty("waitUntilRunning");
    expect(sandbox.sandboxId).toBe(`sandbox-for-template-${templateId}`);
  });

  it("routes NetworkConfig operations and create-time binding", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });
    const templateId = "11111111-1111-1111-1111-111111111111";

    await client.createNetworkConfig("agent-net", {
      network: { egress: [{ dnsName: "pypi.org" }] },
      requestId: "req-1",
      timeoutMs: 11,
    });
    await client.getNetworkConfig("agent-net");
    await client.listNetworkConfigs({ platformManaged: false });
    await client.updateNetworkConfig("agent-net", { egress: [] });
    await client.deleteNetworkConfig("agent-net", { missingOk: true });
    await client.run(["echo"], { networkConfigId: "agent-net", waitUntilRunning: false });
    await client.runFromTemplate(templateId, {
      networkConfigId: "agent-net",
      waitUntilRunning: false,
    });

    expect(expectSingle(calls.createNetworkConfig)).toEqual({
      network: { egress: [{ dnsName: "pypi.org" }] },
      networkConfigId: "agent-net",
      requestId: "req-1",
      timeoutMs: 11,
    });
    expect(expectSingle(calls.listNetworkConfigs)).toMatchObject({ platformManaged: false });
    // The egress write reads first and pins the etag it saw.
    expect(calls.getNetworkConfig.map((request) => request.networkConfigId)).toEqual([
      "agent-net",
      "agent-net",
    ]);
    expect(expectSingle(calls.updateNetworkConfig)).toEqual({
      etag: "etag-read",
      network: { egress: [] },
      networkConfigId: "agent-net",
      updateMask: ["egress"],
    });
    expect(expectSingle(calls.deleteNetworkConfig)).toEqual({
      allowMissing: true,
      networkConfigId: "agent-net",
    });
    expect(expectSingle(calls.start)).toMatchObject({ networkConfigId: "agent-net" });
    expect(expectSingle(calls.startFromTemplate)).toMatchObject({ networkConfigId: "agent-net" });
  });

  it("routes Volume operations", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });

    await client.createVolume("team-data", {
      source: { managed: {} },
      description: "shared",
      requestId: "req-v",
      timeoutMs: 7,
    });
    await client.createVolume("claim-data", {
      source: { pvc: { runnerId: "runner-1", namespace: "ml", claimName: "data" } },
      readOnly: true,
    });
    await client.getVolume("team-data");
    await client.listVolumes({ states: ["ready"], runnerIds: ["runner-1"] });
    await client.updateVolume("team-data", { description: "renamed" });
    await client.validateVolume("team-data");
    await client.waitUntilVolumeReady("team-data");
    await client.deleteVolume("team-data", { missingOk: true, force: true });

    expect(calls.createVolume).toEqual([
      {
        description: "shared",
        requestId: "req-v",
        source: { managed: {} },
        timeoutMs: 7,
        volumeId: "team-data",
      },
      {
        readOnly: true,
        source: { pvc: { runnerId: "runner-1", namespace: "ml", claimName: "data" } },
        volumeId: "claim-data",
      },
    ]);
    expect(calls.getVolume.map((request) => request.volumeId)).toEqual(["team-data", "team-data"]);
    expect(expectSingle(calls.listVolumes)).toMatchObject({
      runnerIds: ["runner-1"],
      states: ["ready"],
    });
    expect(expectSingle(calls.updateVolume)).toEqual({
      description: "renamed",
      volumeId: "team-data",
    });
    expect(expectSingle(calls.validateVolume)).toMatchObject({ volumeId: "team-data" });
    expect(expectSingle(calls.deleteVolume)).toEqual({
      allowMissing: true,
      force: true,
      volumeId: "team-data",
    });
  });

  it("routes runner discovery and applies capacity filters client-side", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });

    const runners = await client.listRunners({
      gpuType: "A100",
      healthyOnly: true,
      minAvailableCpuMillicores: 1_000,
      serviceVisibility: "public",
    });
    const runner = await client.getRunner("runner-1", { organizationId: "org-2", timeoutMs: 50 });

    expect(expectSingle(calls.listRunners)).toMatchObject({
      gpuType: "A100",
      healthyOnly: true,
      includeResources: true,
      serviceVisibility: "public",
    });
    expect(runners.map((row) => row.runnerId)).toEqual(["runner-1"]);
    expect(expectSingle(calls.getRunner)).toMatchObject({
      organizationId: "org-2",
      runnerId: "runner-1",
    });
    expect(runner.organizationId).toBe("org-2");
  });

  it("routes snapshot bucket config reads and full replacements", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });

    const current = await client.getSnapshotBucketConfig({ timeoutMs: 40 });
    const updated = await client.setSnapshotBucketConfig({ bucketName: "org-fss" });
    await client.setSnapshotBucketConfig({ bucketName: "", region: "" });

    expect(current.mode).toBe("cw_managed");
    expect(updated).toMatchObject({ bucketName: "org-fss", mode: "bring_your_own" });
    expect(calls.getSnapshotBucketConfig).toHaveLength(1);
    expect(calls.updateSnapshotBucketConfig).toEqual([
      expect.objectContaining({ bucketName: "org-fss", region: "" }),
      expect.objectContaining({ bucketName: "", region: "" }),
    ]);
  });

  it("routes runFromFile through startFromFile with raw file bytes", async () => {
    const { calls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });
    const contents = new TextEncoder().encode("services:\n  main:\n    image: python:3.11\n  \n");

    const sandbox = await client.runFromFile(contents, {
      imageOverrides: { api: "python:3.12" },
      primaryService: "main",
      waitUntilRunning: false,
    });

    expect(calls.start).toEqual([]);
    expect(calls.startFromTemplate).toEqual([]);
    expect(expectSingle(calls.startFromFile)).toMatchObject({
      contents,
      fileType: "compose",
      imageOverrides: { api: "python:3.12" },
      primaryService: "main",
    });
    expect(expectSingle(calls.startFromFile)).not.toHaveProperty("waitUntilRunning");
    expect(sandbox.sandboxId).toBe("sandbox-from-file");
  });

  it("attaches sandbox ids and normalized payloads for sandbox operations", async () => {
    const { calls, adapterCalls, transport, fileAdapter } = createContractTransport();
    const client = new SandboxClient({ fileAdapter, transport });
    const sandbox = await client.run(["python"], { waitUntilRunning: false });

    await sandbox.exec(["pwd"], { cwd: "/tmp", timeoutMs: 100 });
    await sandbox.commands.start(["cat"], { stdin: true, timeoutMs: 200 });
    await sandbox.shell({ cols: 80, command: ["/bin/sh"], rows: 24, timeoutMs: 250 });
    await sandbox.files.write("/tmp/hello.txt", "hello", { timeoutMs: 300 });
    await sandbox.files.read("/tmp/hello.txt", { timeoutMs: 400 });
    await sandbox.logs.stream({ follow: true, timeoutMs: 500 });
    await sandbox.getBuildLogs("api", { timeoutMs: 600 });
    await sandbox.stop({ gracefulShutdownSeconds: 1 });
    await sandbox.delete({ timeoutMs: 700 });

    const expectedSandboxId = "sandbox-for-python";
    expect(expectSingle(calls.exec)).toMatchObject({
      command: ["pwd"],
      cwd: "/tmp",
      sandboxId: expectedSandboxId,
      timeoutMs: 100,
    });
    expect(expectSingle(calls.startCommand)).toMatchObject({
      command: ["cat"],
      sandboxId: expectedSandboxId,
      stdin: true,
      timeoutMs: 200,
    });
    expect(expectSingle(calls.startShell)).toMatchObject({
      cols: 80,
      command: ["/bin/sh"],
      rows: 24,
      sandboxId: expectedSandboxId,
      timeoutMs: 250,
    });
    expect(expectSingle(adapterCalls.writeFile)).toMatchObject({
      path: "/tmp/hello.txt",
      sandboxId: expectedSandboxId,
      timeoutMs: 300,
    });
    expect(new TextDecoder().decode(expectSingle(adapterCalls.writeFile).content)).toBe("hello");
    expect(expectSingle(adapterCalls.readFile)).toMatchObject({
      path: "/tmp/hello.txt",
      sandboxId: expectedSandboxId,
      timeoutMs: 400,
    });
    expect(expectSingle(calls.streamLogs)).toMatchObject({
      follow: true,
      mode: "lines",
      sandboxId: expectedSandboxId,
      timeoutMs: 500,
    });
    expect(expectSingle(calls.getBuildLogs)).toEqual({
      sandboxId: expectedSandboxId,
      service: "api",
      timeoutMs: 600,
    });
    expect(expectSingle(calls.stop)).toMatchObject({
      gracefulShutdownSeconds: 1,
      sandboxId: expectedSandboxId,
    });
    expect(calls.delete.at(-1)).toMatchObject({
      sandboxId: expectedSandboxId,
      timeoutMs: 700,
    });
  });
});

function createContractTransport(): {
  readonly adapterCalls: AdapterCalls;
  readonly calls: TransportCalls;
  readonly fileAdapter: ReturnType<typeof createFakeFileAdapter>;
  readonly transport: SandboxTransport;
} {
  const calls: TransportCalls = {
    createNetworkConfig: [],
    delete: [],
    deleteNetworkConfig: [],
    createVolume: [],
    deleteVolume: [],
    getVolume: [],
    listVolumes: [],
    updateVolume: [],
    validateVolume: [],
    getNetworkConfig: [],
    getRunner: [],
    getSnapshotBucketConfig: [],
    updateSnapshotBucketConfig: [],
    listNetworkConfigs: [],
    listRunners: [],
    updateNetworkConfig: [],
    exec: [],
    get: [],
    getBuildLogs: [],
    list: [],
    purge: [],
    start: [],
    startFromFile: [],
    startFromTemplate: [],
    startCommand: [],
    startShell: [],
    stop: [],
    streamLogs: [],
  };

  const adapterCalls: AdapterCalls = {
    readFile: [],
    writeFile: [],
  };

  let stopped = false;

  const fileAdapter = createFakeFileAdapter({
    async write(request) {
      adapterCalls.writeFile.push(request);
    },
    async read(request): Promise<ReadFileResult> {
      adapterCalls.readFile.push(request);
      return { content: new Uint8Array() };
    },
  });

  return {
    adapterCalls,
    calls,
    fileAdapter,
    transport: {
      async delete(request) {
        calls.delete.push(request);
      },
      async createFileSystemSnapshot(request) {
        return createFakeSnapshot(`snapshot-for-${request.sandboxId}`, { state: "creating" });
      },
      async deleteFileSystemSnapshot() {
        return undefined;
      },
      async getSnapshotBucketConfig(request) {
        calls.getSnapshotBucketConfig.push(request);
        return { mode: "cw_managed" };
      },
      async updateSnapshotBucketConfig(request) {
        calls.updateSnapshotBucketConfig.push(request);
        return { bucketName: request.bucketName, mode: "bring_your_own", region: request.region };
      },
      async createNetworkConfig(request) {
        calls.createNetworkConfig.push(request);
        return createFakeNetworkConfig(request.networkConfigId);
      },
      async getNetworkConfig(request) {
        calls.getNetworkConfig.push(request);
        return createFakeNetworkConfig(request.networkConfigId, { etag: "etag-read" });
      },
      async listNetworkConfigs(request) {
        calls.listNetworkConfigs.push(request);
        return { networkConfigs: [createFakeNetworkConfig("nc-listed")] };
      },
      async updateNetworkConfig(request) {
        calls.updateNetworkConfig.push(request);
        return createFakeNetworkConfig(request.networkConfigId, { network: request.network });
      },
      async deleteNetworkConfig(request) {
        calls.deleteNetworkConfig.push(request);
      },
      async createVolume(request) {
        calls.createVolume.push(request);
        return createFakeVolume(request.volumeId, { state: "validating" });
      },
      async getVolume(request) {
        calls.getVolume.push(request);
        return createFakeVolume(request.volumeId);
      },
      async listVolumes(request) {
        calls.listVolumes.push(request);
        return { volumes: [createFakeVolume("vol-listed")] };
      },
      async updateVolume(request) {
        calls.updateVolume.push(request);
        return createFakeVolume(request.volumeId, { description: request.description });
      },
      async deleteVolume(request) {
        calls.deleteVolume.push(request);
      },
      async validateVolume(request) {
        calls.validateVolume.push(request);
        return createFakeVolume(request.volumeId);
      },
      async listRunners(request) {
        calls.listRunners.push(request);
        return {
          runners: [
            createFakeRunner("runner-1", {
              resources: {
                availableCpuMillicores: 2_000,
                availableMemoryBytes: 1024,
                availableGpuCount: 0,
                runningSandboxes: 1,
              },
            }),
            createFakeRunner("runner-shared", { isShared: true }),
          ],
        };
      },
      async getRunner(request) {
        calls.getRunner.push(request);
        return createFakeRunner(request.runnerId, { organizationId: request.organizationId });
      },
      async exec(request): Promise<ProcessResult> {
        calls.exec.push(request);
        return createProcessResult(request.command);
      },
      async get(request) {
        calls.get.push(request);
        return {
          sandboxId: request.sandboxId,
          status: stopped ? "terminated" : "running",
        };
      },
      async getBuildLogs(request) {
        calls.getBuildLogs.push(request);
        return { url: "https://storage.example.com/build.log" };
      },
      async getFileSystemSnapshot(request) {
        return createFakeSnapshot(request.snapshotId);
      },
      async listFileSystemSnapshots() {
        return { snapshots: [] };
      },
      async list(options) {
        calls.list.push(options);
        return {
          sandboxes: [],
        };
      },
      async purge(options) {
        calls.purge.push(options);
        return { failedSandboxIds: [], purgeCount: 2, retryableFailedSandboxIds: [] };
      },
      async start(request) {
        calls.start.push(request);
        return {
          sandboxId: `sandbox-for-${request.command?.[0]}`,
          status: "running",
        };
      },
      async startFromTemplate(request) {
        calls.startFromTemplate.push(request);
        return {
          sandboxId: `sandbox-for-template-${request.templateId}`,
          status: "running",
        };
      },
      async startFromFile(request) {
        calls.startFromFile.push(request);
        return {
          sandboxId: "sandbox-from-file",
          status: "running",
        };
      },
      startCommand: ((request: StartCommandRequest) => {
        calls.startCommand.push(request);
        return Promise.resolve(
          request.stdin === true
            ? createCommandProcess(request.command, true)
            : createCommandProcess(request.command),
        );
      }) as SandboxTransport["startCommand"],
      async startShell(request) {
        calls.startShell.push(request);
        return createTerminalSession(request.command);
      },
      async stop(request) {
        calls.stop.push(request);
        stopped = true;
      },
      async streamLogs(request): Promise<LogEntryStream | LogRawStream | LogStream> {
        calls.streamLogs.push(request);
        return createLogStream(request.mode);
      },
    },
  };
}

function expectSingle<T>(values: readonly T[]): T {
  expect(values).toHaveLength(1);
  const value = values[0];
  expect(value).toBeDefined();
  return value as T;
}
