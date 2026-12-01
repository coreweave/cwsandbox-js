// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type {
  CommandProcess,
  CommandProcessWithStdin,
  ProcessResult,
  TerminalSession,
} from "./public/commands.js";
import type { RequestOptions } from "./public/common.js";
import type { RunnerInfo } from "./public/discovery.js";
import type { LogEntryStream, LogRawStream, LogStream } from "./public/logs.js";
import type { NetworkConfigResult } from "./public/network-config.js";
import type {
  FileSystemSnapshotResult,
  ListSandboxesOptions,
  ListSandboxesResult,
  PurgeOptions,
  PurgeResult,
  StartSandboxResult,
} from "./public/sandbox.js";
import type { FileSystemSnapshotBucketConfig } from "./public/snapshot-bucket.js";
import type { VolumeResult } from "./public/volume.js";
import type {
  CreateFileSystemSnapshotRequest,
  CreateNetworkConfigRequest,
  DeleteFileSystemSnapshotRequest,
  DeleteNetworkConfigRequest,
  DeleteSandboxRequest,
  ExecRequest,
  GetBuildLogsRequest,
  GetBuildLogsResult,
  GetFileSystemSnapshotRequest,
  GetNetworkConfigRequest,
  GetRunnerRequest,
  GetSandboxRecord,
  GetSandboxRequest,
  ListFileSystemSnapshotsRequest,
  ListFileSystemSnapshotsResult,
  ListNetworkConfigsRequest,
  ListNetworkConfigsResult,
  ListRunnersRequest,
  ListRunnersResult,
  StartSandboxFromFileRequest,
  StartSandboxFromTemplateRequest,
  StartSandboxRequest,
  StartCommandRequest,
  StartShellRequest,
  StreamLogsRequest,
  StopSandboxAlreadyGone,
  StopSandboxRequest,
  StopSandboxSnapshots,
  UpdateNetworkConfigRequest,
  CreateVolumeRequest,
  DeleteVolumeRequest,
  GetVolumeRequest,
  ListVolumesRequest,
  ListVolumesResult,
  UpdateSnapshotBucketConfigRequest,
  UpdateVolumeRequest,
  ValidateVolumeRequest,
} from "./transport/types.js";

export interface SandboxTransport {
  start(request: StartSandboxRequest): Promise<StartSandboxResult>;
  startFromTemplate(request: StartSandboxFromTemplateRequest): Promise<StartSandboxResult>;
  startFromFile(request: StartSandboxFromFileRequest): Promise<StartSandboxResult>;
  get(request: GetSandboxRequest): Promise<GetSandboxRecord>;
  getBuildLogs(request: GetBuildLogsRequest): Promise<GetBuildLogsResult>;
  list(options: ListSandboxesOptions): Promise<ListSandboxesResult>;
  delete(request: DeleteSandboxRequest): Promise<void>;
  purge(options: PurgeOptions): Promise<PurgeResult>;
  createFileSystemSnapshot(
    request: CreateFileSystemSnapshotRequest,
  ): Promise<FileSystemSnapshotResult>;
  getFileSystemSnapshot(request: GetFileSystemSnapshotRequest): Promise<FileSystemSnapshotResult>;
  listFileSystemSnapshots(
    request: ListFileSystemSnapshotsRequest,
  ): Promise<ListFileSystemSnapshotsResult>;
  deleteFileSystemSnapshot(request: DeleteFileSystemSnapshotRequest): Promise<void>;
  getSnapshotBucketConfig(request: RequestOptions): Promise<FileSystemSnapshotBucketConfig>;
  updateSnapshotBucketConfig(
    request: UpdateSnapshotBucketConfigRequest,
  ): Promise<FileSystemSnapshotBucketConfig>;
  createNetworkConfig(request: CreateNetworkConfigRequest): Promise<NetworkConfigResult>;
  getNetworkConfig(request: GetNetworkConfigRequest): Promise<NetworkConfigResult>;
  listNetworkConfigs(request: ListNetworkConfigsRequest): Promise<ListNetworkConfigsResult>;
  updateNetworkConfig(request: UpdateNetworkConfigRequest): Promise<NetworkConfigResult>;
  deleteNetworkConfig(request: DeleteNetworkConfigRequest): Promise<void>;
  createVolume(request: CreateVolumeRequest): Promise<VolumeResult>;
  getVolume(request: GetVolumeRequest): Promise<VolumeResult>;
  listVolumes(request: ListVolumesRequest): Promise<ListVolumesResult>;
  updateVolume(request: UpdateVolumeRequest): Promise<VolumeResult>;
  deleteVolume(request: DeleteVolumeRequest): Promise<void>;
  validateVolume(request: ValidateVolumeRequest): Promise<VolumeResult>;
  listRunners(request: ListRunnersRequest): Promise<ListRunnersResult>;
  getRunner(request: GetRunnerRequest): Promise<RunnerInfo>;
  exec(request: ExecRequest): Promise<ProcessResult>;
  startCommand(request: StartCommandRequest & { readonly stdin?: false }): Promise<CommandProcess>;
  startCommand(
    request: StartCommandRequest & { readonly stdin: true },
  ): Promise<CommandProcessWithStdin>;
  startCommand(request: StartCommandRequest): Promise<CommandProcess | CommandProcessWithStdin>;
  startShell(request: StartShellRequest): Promise<TerminalSession>;
  streamLogs(request: StreamLogsRequest): Promise<LogEntryStream | LogRawStream | LogStream>;
  stop(request: StopSandboxRequest): Promise<void | StopSandboxAlreadyGone | StopSandboxSnapshots>;
}
