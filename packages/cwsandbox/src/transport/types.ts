// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type {
  Command,
  ExecOptions,
  ShellOptions,
  StartCommandOptions,
} from "../public/commands.js";
import type { RequestOptions, Seconds } from "../public/common.js";
import type { DataPlaneMode } from "../public/data-plane.js";
import type { RunnerInfo } from "../public/discovery.js";
import type { MountedFiles } from "../public/files.js";
import type { LogStreamMode, LogStreamOptions } from "../public/logs.js";
import type { NetworkConfigResult, NetworkConfigUpdateField } from "../public/network-config.js";
import type { NetworkOptions, Service, ServiceVisibility } from "../public/network.js";
import type { ResourceOptions } from "../public/resources.js";
import type {
  CreateRetryOptions,
  EnvironmentVariables,
  FileSystemSnapshotOptions,
  FileSystemSnapshotResult,
  ResourceScope,
  GetSandboxResult,
  ImagePullCredentials,
  PlacementMode,
  SandboxAnnotations,
  SandboxControl,
  SandboxFileType,
  SandboxId,
  SandboxObjectStorageAccess,
  SandboxRunOptions,
  SandboxTag,
  StopOptions,
} from "../public/sandbox.js";
import type { Secrets } from "../public/secrets.js";
import type { VolumeResult, VolumeSource, VolumeState } from "../public/volume.js";

export interface ListFileSystemSnapshotsRequest extends RequestOptions {
  readonly scope?: ResourceScope;
  readonly pageToken?: string;
  readonly sourceSandboxId?: string;
}

export interface ListFileSystemSnapshotsResult {
  readonly nextPageToken?: string;
  readonly snapshots: readonly FileSystemSnapshotResult[];
}

export interface StartSandboxRequest extends Omit<SandboxRunOptions, "waitUntilRunning"> {
  /** Omitted when `containers` carries the commands. */
  readonly command?: Command;
}

export interface StartSandboxFromFileRequest extends RequestOptions, CreateRetryOptions {
  readonly contents: Uint8Array;
  readonly primaryService?: string;
  readonly fileType?: SandboxFileType;
  readonly control?: SandboxControl;
  readonly imagePullCredentials?: readonly ImagePullCredentials[];
  readonly imageOverrides?: Readonly<Record<string, string>>;
  readonly defaultResources?: ResourceOptions;
  readonly annotations?: SandboxAnnotations;
  readonly displayName?: string;
  readonly maxLifetimeSeconds?: Seconds;
  readonly network?: NetworkOptions;
  readonly objectStorageAccess?: SandboxObjectStorageAccess;
  readonly placementMode?: PlacementMode;
  readonly runnerIds?: readonly string[];
  readonly requestId?: string;
  readonly tags?: readonly SandboxTag[];
}

export interface StartSandboxFromTemplateRequest extends RequestOptions, CreateRetryOptions {
  readonly templateId: string;
  readonly annotations?: SandboxAnnotations;
  readonly containerImage?: string;
  readonly command?: Command;
  readonly displayName?: string;
  readonly environmentVariables?: EnvironmentVariables;
  readonly fileSystemSnapshot?: FileSystemSnapshotOptions;
  readonly headlessServices?: boolean;
  readonly mountedFiles?: MountedFiles;
  readonly maxLifetimeSeconds?: Seconds;
  readonly network?: NetworkOptions;
  readonly networkConfigId?: string;
  readonly placementMode?: PlacementMode;
  readonly resources?: ResourceOptions;
  readonly runnerIds?: readonly string[];
  readonly services?: readonly Service[];
  readonly secrets?: Secrets;
  readonly tags?: readonly SandboxTag[];
  readonly volumes?: SandboxRunOptions["volumes"];
}

export interface GetSandboxRequest extends RequestOptions {
  readonly sandboxId: SandboxId;
  /**
   * Internal: retry a hinted transient UNAVAILABLE. Set only by stop()'s
   * status check; public getters build requests without it.
   */
  readonly retryHintedUnavailable?: true;
  /**
   * Internal: also return `scratchVolumeNames`. Set only by stop()'s status
   * check for a snapshot; public getters build requests without it.
   */
  readonly includeScratchVolumeNames?: true;
}

/** Get result with the internal fields `GetSandboxRequest` can ask for. */
export interface GetSandboxRecord extends GetSandboxResult {
  /** Scratch volume names from the spec, in order. Only when requested. */
  readonly scratchVolumeNames?: readonly string[];
}

export interface ExecRequest extends Omit<ExecOptions, "check"> {
  readonly command: Command;
  readonly dataPlaneMode?: DataPlaneMode;
  readonly sandboxId: SandboxId;
}

export interface StartCommandRequest extends StartCommandOptions {
  readonly command: Command;
  readonly dataPlaneMode?: DataPlaneMode;
  readonly sandboxId: SandboxId;
}

export interface StartShellRequest extends Omit<ShellOptions, "command"> {
  readonly command: Command;
  readonly dataPlaneMode?: DataPlaneMode;
  readonly sandboxId: SandboxId;
}

export interface StreamLogsRequest extends LogStreamOptions {
  readonly dataPlaneMode?: DataPlaneMode;
  readonly mode: LogStreamMode;
  readonly sandboxId: SandboxId;
}

export interface StopSandboxRequest extends Omit<
  StopOptions,
  "missingOk" | "snapshotOnStop" | "waitForSnapshot"
> {
  readonly allowMissing?: boolean;
  readonly sandboxId: SandboxId;
  /**
   * Scratch volumes to snapshot before shutdown. A snapshot stop is sent
   * once, never retried, and `requestId` applies only to it.
   */
  readonly snapshotVolumes?: readonly string[];
}

/** A retried stop established absence; skip terminal-status polling. */
export interface StopSandboxAlreadyGone {
  readonly alreadyGone: true;
}

/** A snapshot stop was accepted: one ID per requested volume, in order. */
export interface StopSandboxSnapshots {
  readonly fileSystemSnapshotIds: readonly string[];
}

export interface DeleteSandboxRequest extends RequestOptions {
  readonly allowMissing?: boolean;
  readonly sandboxId: SandboxId;
}

export interface CreateFileSystemSnapshotRequest extends RequestOptions {
  readonly scope?: ResourceScope;
  readonly requestId: string;
  readonly sandboxId: SandboxId;
  /** Omitted when the sandbox has 0 or 1 scratch; required by Gateway when it has more. */
  readonly scratchVolumeName?: string;
}

export interface GetBuildLogsRequest extends RequestOptions {
  readonly sandboxId: SandboxId;
  readonly service: string;
}

/** Holds the presigned URL; wrap it in `SandboxBuildLogs` before it leaves the SDK. */
export interface GetBuildLogsResult {
  readonly url: string;
  readonly expireTime?: Date;
}

export interface GetFileSystemSnapshotRequest extends RequestOptions {
  readonly snapshotId: string;
}

export interface DeleteFileSystemSnapshotRequest extends RequestOptions {
  readonly allowMissing?: boolean;
  readonly snapshotId: string;
}

export interface CreateNetworkConfigRequest extends RequestOptions {
  readonly network?: NetworkOptions;
  readonly networkConfigId: string;
  readonly requestId?: string;
}

export interface GetNetworkConfigRequest extends RequestOptions {
  readonly networkConfigId: string;
}

export interface ListNetworkConfigsRequest extends RequestOptions {
  readonly pageToken?: string;
  readonly platformManaged?: boolean;
}

export interface ListNetworkConfigsResult {
  readonly networkConfigs: readonly NetworkConfigResult[];
  readonly nextPageToken?: string;
}

export interface UpdateNetworkConfigRequest extends RequestOptions {
  readonly etag?: string;
  readonly network: NetworkOptions;
  readonly networkConfigId: string;
  /** Always explicit: the backend reads an omitted mask differently. */
  readonly updateMask: readonly NetworkConfigUpdateField[];
}

export interface DeleteNetworkConfigRequest extends RequestOptions {
  readonly allowMissing?: boolean;
  readonly networkConfigId: string;
}

export interface CreateVolumeRequest extends RequestOptions {
  readonly description?: string;
  readonly readOnly?: boolean;
  readonly requestId?: string;
  readonly source: VolumeSource;
  readonly volumeId: string;
}

export interface GetVolumeRequest extends RequestOptions {
  readonly volumeId: string;
}

export interface ListVolumesRequest extends RequestOptions {
  readonly pageToken?: string;
  readonly runnerIds?: readonly string[];
  readonly states?: readonly VolumeState[];
}

export interface ListVolumesResult {
  readonly nextPageToken?: string;
  readonly volumes: readonly VolumeResult[];
}

export interface UpdateVolumeRequest extends RequestOptions {
  readonly description: string;
  readonly volumeId: string;
}

export interface DeleteVolumeRequest extends RequestOptions {
  readonly allowMissing?: boolean;
  readonly force?: boolean;
  readonly volumeId: string;
}

export interface ValidateVolumeRequest extends RequestOptions {
  readonly volumeId: string;
}

export interface ListRunnersRequest extends RequestOptions {
  readonly architecture?: string;
  readonly gpuType?: string;
  readonly healthyOnly?: boolean;
  /** Ask for the full view, which adds live resources for owned runners. */
  readonly includeResources?: boolean;
  readonly pageToken?: string;
  readonly runnerGroupId?: string;
  readonly serviceVisibility?: ServiceVisibility;
}

export interface ListRunnersResult {
  readonly nextPageToken?: string;
  readonly runners: readonly RunnerInfo[];
}

export interface GetRunnerRequest extends RequestOptions {
  readonly organizationId: string;
  readonly runnerId: string;
}

export interface UpdateSnapshotBucketConfigRequest extends RequestOptions {
  /** `""` means the CoreWeave-managed bucket. */
  readonly bucketName: string;
  readonly region: string;
}
