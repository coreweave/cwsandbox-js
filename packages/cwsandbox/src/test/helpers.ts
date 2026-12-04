// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { SandboxClient } from "../client.js";
import type {
  Command,
  CommandInputData,
  CommandInputWriter,
  CommandProcess,
  CommandProcessWithStdin,
  FileSystemSnapshotResult,
  LogEntryStream,
  LogRawStream,
  LogStream,
  LogStreamMode,
  NetworkConfigResult,
  ProcessResult,
  RunnerInfo,
  SandboxStatus,
  TerminalSession,
  VolumeResult,
} from "../index.js";
import type { SandboxTransport } from "../transport.js";
import type { FileAdapter } from "../transport/file-adapter.js";
import type { StartCommandRequest } from "../transport/types.js";

const textEncoder = new TextEncoder();

export function createFakeSnapshot(
  snapshotId: string,
  overrides: Partial<FileSystemSnapshotResult> = {},
): FileSystemSnapshotResult {
  return {
    snapshotId,
    state: "ready",
    trigger: "unspecified",
    ...overrides,
  };
}

export function createFakeNetworkConfig(
  networkConfigId: string,
  overrides: Partial<NetworkConfigResult> = {},
): NetworkConfigResult {
  return {
    networkConfigId,
    network: {},
    etag: "etag-1",
    platformManaged: false,
    unsupportedFields: [],
    ...overrides,
  };
}

export function createFakeVolume(
  volumeId: string,
  overrides: Partial<VolumeResult> = {},
): VolumeResult {
  return {
    volumeId,
    source: { managed: {} },
    readOnly: false,
    description: "",
    state: "ready",
    locality: "global",
    accessModes: [],
    attachedSandboxCount: 0,
    ...overrides,
  };
}

export function createFakeRunner(
  runnerId: string,
  overrides: Partial<RunnerInfo> = {},
): RunnerInfo {
  return {
    runnerId,
    organizationId: "org-1",
    tags: [],
    healthy: true,
    isShared: false,
    maxCpuMillicores: 4_000,
    maxMemoryBytes: 16 * 1024 ** 3,
    maxGpuCount: 0,
    supportedGpuTypes: [],
    supportedArchitectures: ["amd64"],
    supportsPrivileged: false,
    availableStorageClasses: [],
    supportedServiceVisibilities: ["public"],
    ...overrides,
  };
}

export function createProcessResult(
  command: Command,
  overrides: Partial<ProcessResult> = {},
): ProcessResult {
  const stdout = overrides.stdout ?? command.join(" ");
  const stderr = overrides.stderr ?? "";
  const stdoutBytes = overrides.stdoutBytes ?? textEncoder.encode(stdout);
  const stderrBytes = overrides.stderrBytes ?? textEncoder.encode(stderr);
  const exitCode = overrides.exitCode ?? 0;

  return {
    command,
    exitCode,
    failed: exitCode !== 0,
    ok: exitCode === 0,
    stderr,
    stderrBytes,
    stderrBytesProduced: stderrBytes.byteLength,
    stderrTruncated: false,
    stdout,
    stdoutBytes,
    stdoutBytesProduced: stdoutBytes.byteLength,
    stdoutTruncated: false,
    ...overrides,
  };
}

export function createCommandInputWriter(): CommandInputWriter {
  return {
    closed: false,
    async close() {
      return undefined;
    },
    async write(_data: CommandInputData) {
      return undefined;
    },
    async writeln(_text: string) {
      return undefined;
    },
  };
}

export function createCommandProcess(command: Command): CommandProcess;
export function createCommandProcess(command: Command, stdin: true): CommandProcessWithStdin;
export function createCommandProcess(
  command: Command,
  stdin = false,
): CommandProcess | CommandProcessWithStdin {
  const process = {
    cancel: async () => undefined,
    command,
    exitCode: 0,
    stderr: emptyStream(),
    status: "exited" as const,
    stdout: streamFrom([command.join(" ")]),
    poll() {
      return 0;
    },
    async wait() {
      return createProcessResult(command);
    },
  };

  if (stdin) {
    return {
      ...process,
      stdin: createCommandInputWriter(),
    };
  }

  return process;
}

export function createLogStream(mode: "lines"): LogStream;
export function createLogStream(mode: "entries"): LogEntryStream;
export function createLogStream(mode: "raw"): LogRawStream;
export function createLogStream(mode: LogStreamMode): LogEntryStream | LogRawStream | LogStream;
export function createLogStream(mode: LogStreamMode): LogEntryStream | LogRawStream | LogStream {
  const base = {
    cancel: async () => undefined,
    close: async () => undefined,
    closed: true,
    offset: undefined,
    sessionId: undefined,
  };

  if (mode === "entries") {
    return {
      ...base,
      [Symbol.asyncIterator]: async function* () {},
    };
  }

  if (mode === "raw") {
    return {
      ...base,
      [Symbol.asyncIterator]: async function* () {},
    };
  }

  return {
    ...base,
    [Symbol.asyncIterator]: async function* () {},
  };
}

export function createTerminalSession(command: Command): TerminalSession {
  const result = {
    command,
    exitCode: 0,
  };

  return {
    cancel: async () => undefined,
    command,
    exitCode: 0,
    output: byteStreamFrom([new TextEncoder().encode(command.join(" "))]),
    poll() {
      return 0;
    },
    resize: async () => undefined,
    status: "exited",
    stdin: createCommandInputWriter(),
    async wait() {
      return result;
    },
  };
}

export function createFakeFileAdapter(overrides: Partial<FileAdapter> = {}): FileAdapter {
  return {
    async read() {
      return { content: new Uint8Array() };
    },
    async write() {
      return undefined;
    },
    readStream() {
      return emptyBinaryIterable();
    },
    async writeStream() {
      return undefined;
    },
    async runScript() {
      return { exitCode: 0, stderr: "", stdout: "" };
    },
    ...overrides,
  };
}

export function createFakeTransport(
  statuses: readonly SandboxStatus[] = ["running"],
): SandboxTransport {
  const statusQueue = [...statuses];
  let stopped = false;

  return {
    async start(request) {
      return {
        sandboxId: `sandbox-for-${request.command?.[0]}`,
        status: "running",
      };
    },
    async startFromTemplate(request) {
      return {
        sandboxId: `sandbox-for-template-${request.templateId}`,
        status: "running",
      };
    },
    async startFromFile() {
      return {
        sandboxId: "sandbox-from-file",
        status: "running",
      };
    },
    async get(request) {
      if (stopped) {
        return {
          sandboxId: request.sandboxId,
          status: "terminated",
        };
      }

      return {
        sandboxId: request.sandboxId,
        status: statusQueue.shift() ?? statuses.at(-1) ?? "running",
      };
    },
    async getBuildLogs() {
      return { url: "https://storage.example.com/build.log" };
    },
    async list() {
      return {
        sandboxes: [
          {
            sandboxId: "sandbox-for-echo",
            status: stopped ? "terminated" : (statusQueue.at(0) ?? statuses.at(-1) ?? "running"),
          },
        ],
      };
    },
    async delete() {
      return undefined;
    },
    async purge() {
      return { failedSandboxIds: [], purgeCount: 0, retryableFailedSandboxIds: [] };
    },
    async createFileSystemSnapshot() {
      return createFakeSnapshot("snapshot-1", { state: "creating" });
    },
    async getFileSystemSnapshot(request) {
      return createFakeSnapshot(request.snapshotId);
    },
    async listFileSystemSnapshots() {
      return { snapshots: [] };
    },
    async deleteFileSystemSnapshot() {
      return undefined;
    },
    async getSnapshotBucketConfig() {
      return { effectiveBucketName: "cw-managed-bucket", mode: "cw_managed" };
    },
    async updateSnapshotBucketConfig(request) {
      return request.bucketName === ""
        ? { effectiveBucketName: "cw-managed-bucket", mode: "cw_managed" }
        : {
            bucketName: request.bucketName,
            effectiveBucketName: request.bucketName,
            mode: "bring_your_own",
            region: request.region,
          };
    },
    async createNetworkConfig(request) {
      return createFakeNetworkConfig(request.networkConfigId, { network: request.network ?? {} });
    },
    async getNetworkConfig(request) {
      return createFakeNetworkConfig(request.networkConfigId);
    },
    async listNetworkConfigs() {
      return { networkConfigs: [] };
    },
    async updateNetworkConfig(request) {
      return createFakeNetworkConfig(request.networkConfigId, {
        etag: "etag-2",
        network: request.network,
      });
    },
    async deleteNetworkConfig() {
      return undefined;
    },
    async createVolume(request) {
      return createFakeVolume(request.volumeId, {
        source: request.source,
        readOnly: request.readOnly === true,
        description: request.description ?? "",
        state: "validating",
      });
    },
    async getVolume(request) {
      return createFakeVolume(request.volumeId);
    },
    async listVolumes() {
      return { volumes: [] };
    },
    async updateVolume(request) {
      return createFakeVolume(request.volumeId, { description: request.description });
    },
    async deleteVolume() {
      return undefined;
    },
    async validateVolume(request) {
      return createFakeVolume(request.volumeId);
    },
    async listRunners() {
      return { runners: [] };
    },
    async getRunner(request) {
      return createFakeRunner(request.runnerId, { organizationId: request.organizationId });
    },
    async exec(request) {
      return createProcessResult(request.command);
    },
    startCommand: ((request: StartCommandRequest) =>
      Promise.resolve(
        request.stdin === true
          ? createCommandProcess(request.command, true)
          : createCommandProcess(request.command),
      )) as SandboxTransport["startCommand"],
    async startShell(request) {
      return createTerminalSession(request.command);
    },
    async streamLogs(request) {
      return createLogStream(request.mode);
    },
    async stop() {
      stopped = true;
      return undefined;
    },
  };
}

async function* emptyStream(): AsyncIterable<string> {}

async function* emptyBinaryIterable(): AsyncIterable<Uint8Array> {}

async function* byteStreamFrom(values: readonly Uint8Array[]): AsyncIterable<Uint8Array> {
  for (const value of values) {
    yield value;
  }
}

async function* streamFrom(values: readonly string[]): AsyncIterable<string> {
  for (const value of values) {
    yield value;
  }
}

export function createTrackingTransport(): {
  readonly stoppedSandboxIds: string[];
  readonly transport: SandboxTransport;
} {
  const stoppedSandboxIds: string[] = [];
  const base = createFakeTransport();

  return {
    stoppedSandboxIds,
    transport: {
      ...base,
      async stop(request) {
        stoppedSandboxIds.push(request.sandboxId);
        await base.stop(request);
      },
    },
  };
}

export function createClient(
  transport: SandboxTransport = createFakeTransport(),
  fileAdapter: FileAdapter = createFakeFileAdapter(),
): SandboxClient {
  return new SandboxClient({ fileAdapter, transport });
}
