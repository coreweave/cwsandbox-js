// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type {
  CommandInput,
  ExecOptions,
  ProcessResult,
  SandboxCommands,
  ShellOptions,
  TerminalSession,
} from "./commands.js";
import type { Milliseconds, RequestOptions, Seconds } from "./common.js";
import type { Container } from "./containers.js";
import type { DataPlaneOptions } from "./data-plane.js";
import type { MountedFiles, SandboxFiles } from "./files.js";
import type { SandboxLogs } from "./logs.js";
import type { NetworkConfigResult, UpdateNetworkConfigOptions } from "./network-config.js";
import type {
  DnsEgressMode,
  EffectiveEgressRule,
  EffectiveIngressRule,
  HttpsEndpointStatus,
  NetworkOptions,
  Service,
  ServiceProtocol,
  ServiceUrl,
  TlsPassthroughEndpointStatus,
} from "./network.js";
import type { ResourceOptions, ResourceSpec } from "./resources.js";
import type { Secrets } from "./secrets.js";

export type EnvironmentVariables = Readonly<Record<string, string>>;
export interface FromIdOptions extends RequestOptions, DataPlaneOptions {}
export type SandboxAnnotations = Readonly<Record<string, string>>;
export type SandboxId = string;
export type SandboxTag = string;

export type SandboxStatus =
  | "pending"
  | "creating"
  | "running"
  | "paused"
  | "terminating"
  | "completed"
  | "failed"
  | "terminated"
  | "unspecified";

/** Document type for `runFromFile`. Compose is pull-only. */
export type SandboxFileType = "compose";

/** Filesystem path (`string`) or raw file bytes. A string is always a path. */
export type SandboxFileContents = string | Uint8Array;

/**
 * Who controls a sandbox's containers. `"container_engine"` runs a Compose
 * file as written under Docker Compose in a container named `cws-engine`.
 * `"unspecified"` and `"platform"` both mean platform control.
 */
export type SandboxControl = "unspecified" | "platform" | "container_engine";

/**
 * Where a sandbox runs: `"serverless"` is the CoreWeave-managed pool, `"cks"`
 * is your organization's own CKS cluster. Omit for the backend default
 * (serverless).
 */
export type PlacementMode = "serverless" | "cks";

/**
 * What `create` does when the first placement mode cannot place the sandbox.
 * `"strict"` (default) fails. `"cks_then_serverless"` and
 * `"serverless_then_cks"` retry once in the other mode with a new request ID.
 */
export type PlacementSpillover = "strict" | "cks_then_serverless" | "serverless_then_cks";

/**
 * Registry pull credentials resolved server-side from a secret store.
 *
 * `store` and `name` select the secret, and `field` optionally selects a field
 * within it. The secret must resolve to an object with non-empty `username`
 * and `password` fields.
 */
export interface ImagePullCredentials {
  readonly field?: string;
  readonly name: string;
  readonly registry: string;
  readonly store: string;
}

/**
 * Seccomp profile name. The backend documents `"RuntimeDefault"` and
 * `"Unconfined"`; other strings are passed through for the server to judge.
 * Empty means unset.
 */
export type SeccompProfile = "RuntimeDefault" | "Unconfined" | (string & {});

/**
 * In-guest privilege for the primary container. These settings stay inside
 * the sandbox isolation boundary, and the runner policy clamps which values
 * are permitted. Omitted fields keep the image and platform defaults.
 */
export interface SecurityContext {
  /** UID for the entrypoint. Omit to use the image user. */
  readonly runAsUser?: number;
  /** GID for the entrypoint. Omit to use the image group. */
  readonly runAsGroup?: number;
  /** Run privileged inside the isolation boundary. Policy-gated. */
  readonly privileged?: boolean;
  readonly allowPrivilegeEscalation?: boolean;
  readonly readOnlyRootFilesystem?: boolean;
  /** Linux capabilities to add, for example `"SYS_PTRACE"`. */
  readonly capabilitiesAdd?: readonly string[];
  readonly capabilitiesDrop?: readonly string[];
  readonly seccompProfile?: SeccompProfile;
}

export type WaitTargetStatus = "completed" | "paused" | "running" | "terminal";

export interface WaitOptions extends RequestOptions {
  readonly targetStatus?: WaitTargetStatus;
}

export type ObjectStoragePermission = "read" | "read-write";

/**
 * Temporary object-storage credentials for the sandbox (OSA / CAIOS).
 * Independent of file-system snapshots.
 */
export interface SandboxObjectStorageAccess {
  readonly buckets: readonly string[];
  readonly permission: ObjectStoragePermission;
  /**
   * Optional prefix that scopes the minted credential. Must satisfy Gateway
   * OSA prefix rules when set (alphanumeric start, trailing `/`, no `..`).
   */
  readonly objectPrefix?: string;
}

/**
 * Named scratch volume for snapshot/restore. Prefer `volumes` when the sandbox
 * needs a non-`workspace` name or more than one mount.
 *
 * Snapshots archive these mounts, not the whole container. `snapshot()` cannot
 * choose among multiple scratches created in this process.
 */
export interface ScratchVolumeOptions {
  /** Unique name within the sandbox (Gateway: 1-63 `[A-Za-z0-9_-]`). */
  readonly name: string;
  /**
   * Absolute directory to mount (not `/`). Must satisfy Gateway mount-path
   * rules (canonical, ≤256 chars, not a reserved system prefix).
   */
  readonly mountPath: string;
  /** Kubernetes resource quantity (e.g. `"10Gi"`). Omit for the platform default. */
  readonly size?: string;
  /** Restore this snapshot at start. Omit or empty for an empty volume. */
  readonly restoreFromSnapshotId?: string;
  /** Registered Volume field. Not valid on a scratch volume. */
  readonly volumeId?: never;
  /** Registered Volume field. Not valid on a scratch volume. */
  readonly subPath?: never;
  /** Registered Volume field. Not valid on a scratch volume. */
  readonly readOnly?: never;
}

/**
 * Mount an existing registered Volume on the primary container. The Volume
 * must already exist in the organization.
 */
export interface RegisteredVolumeOptions {
  /** Unique name within the sandbox (shared with scratch volume names). */
  readonly name: string;
  /** Registered Volume ID. */
  readonly volumeId: string;
  /** Absolute directory to mount (not `/`). Same rules as scratch mounts. */
  readonly mountPath: string;
  /** Relative path inside the Volume to mount instead of its root. */
  readonly subPath?: string;
  readonly readOnly?: boolean;
  /** Scratch volume field. Not valid on a registered Volume. */
  readonly size?: never;
  /** Scratch volume field. Not valid on a registered Volume. */
  readonly restoreFromSnapshotId?: never;
}

/**
 * Convenience single-mount scratch volume for snapshot/restore.
 *
 * Maps to a scratch volume named `workspace` mounted at `mountPath` on the
 * primary container. Snapshots archive that mount, not the whole container.
 * Mutually exclusive with `volumes`.
 */
export interface FileSystemSnapshotOptions {
  /**
   * Absolute directory to mount (not `/`). Must satisfy Gateway mount-path
   * rules (canonical, ≤256 chars, not a reserved system prefix).
   */
  readonly mountPath: string;
  /** Kubernetes resource quantity (e.g. `"10Gi"`). Omit for the platform default. */
  readonly size?: string;
  /** Restore this snapshot at start. Omit or empty for an empty volume. */
  readonly restoreFromSnapshotId?: string;
}

export type FileSystemSnapshotState = "creating" | "ready" | "failed" | "deleting" | "unspecified";

export type FileSystemSnapshotTrigger = "unspecified" | "manual" | "on_delete";

/**
 * Download link for the log of a Compose service build that failed, from
 * `sandbox.getBuildLogs(service)`.
 */
export interface BuildLogs {
  /**
   * Presigned GET URL for the plain-text log. It is a bearer credential:
   * anyone holding it can read the log until `expireTime`, so do not log or
   * share it. It is not an own property of the object, so `JSON.stringify`,
   * object spread, and `console.log` leave it out, and `toString()` redacts it.
   */
  readonly url: string;
  /** When `url` stops working, at most five minutes after it was issued. */
  readonly expireTime: Date | undefined;
  /**
   * Download the log text. Sends no SDK credentials and accepts only
   * http(s) URLs. A redirect or non-2xx answer throws
   * `CWSandboxTransportError` with the HTTP status as `transportCode`; an
   * expired link answers 403, so call `getBuildLogs()` again. Error messages
   * never contain the URL. `timeoutMs` throws `CWSandboxTimeoutError`.
   */
  text(options?: RequestOptions): Promise<string>;
}

/** Visibility within a tenant organization. Only the creator can restore a user snapshot. */
export type ResourceScope = "tenant_org" | "user";

/** File-system snapshot record from Get/List, and from `snapshot()` once READY. */
export interface FileSystemSnapshotResult {
  readonly snapshotId: string;
  readonly state: FileSystemSnapshotState;
  readonly trigger: FileSystemSnapshotTrigger;
  /** Immutable visibility, omitted if the server did not report a known scope. */
  readonly scope?: ResourceScope;
  /** Identity that created the snapshot, when reported by the server. */
  readonly createUserId?: string;
  /** Archive size when Get reports a safe integer; omitted otherwise. */
  readonly sizeBytes?: number;
  readonly stateReason?: string;
  readonly objectBucket?: string;
  readonly sourceSandboxId?: string;
  readonly sourceVolumeName?: string;
  readonly requestId?: string;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
  readonly completedAt?: Date;
}

export interface ListSnapshotsOptions extends RequestOptions {
  /** Server-side filter on every page. Omit to include all visible scopes. */
  readonly scope?: ResourceScope;
  /** Sent on every List page so the server filters by source sandbox. */
  readonly sourceSandboxId?: string;
  /** Client-side filter after a full collect (Python `status`). */
  readonly state?: FileSystemSnapshotState;
}

export interface DeleteSnapshotOptions extends RequestOptions {
  /**
   * When true, treat a missing snapshot (gRPC `NOT_FOUND` or trusted
   * `CWSANDBOX_FSS_NOT_FOUND`) as success. Defaults to `false`.
   */
  readonly missingOk?: boolean;
}

export interface CreateRetryOptions {
  /** Retry definite pool-capacity rejections for this many milliseconds. Default 0 (disabled). */
  readonly createRetryBudgetMs?: Milliseconds;
}

export interface SnapshotOptions extends RequestOptions {
  /**
   * Defaults to "tenant_org", including after restoring a private snapshot.
   * Only the sandbox owner can choose "user". Keep the same scope on retries.
   */
  readonly scope?: ResourceScope;
  /** Transient snapshot-create retry budget. Default 30,000ms; zero disables retries. */
  readonly retryBudgetMs?: Milliseconds;
  /** Reuse this key when reattempting the same snapshot after an ambiguous failure. */
  readonly requestId?: string;
}

export interface SandboxRunOptions extends RequestOptions, DataPlaneOptions, CreateRetryOptions {
  /** Persist and reuse with identical create inputs after an ambiguous response or restart. */
  readonly requestId?: string;
  readonly annotations?: SandboxAnnotations;
  readonly containerImage?: string;
  /**
   * Lookup name for the new sandbox, unique among active sandboxes in the
   * organization and reusable once the sandbox is terminal. Case-sensitive,
   * at most 128 UTF-8 bytes; leading or trailing whitespace, `/`, `\`, `:`,
   * control characters, and UUIDs are rejected. Immutable. A name already in
   * use throws `CWSandboxNameInUseError`. Omit or `""` for no name.
   */
  readonly displayName?: string;
  /**
   * Containers to run, in place of the single-container options. Mutually
   * exclusive with `containerImage`, `environmentVariables`, `mountedFiles`,
   * `resources`, `secrets`, and the `run()` command. Containers without a
   * `command` use their image entrypoint; `create()` adds no keep-alive.
   */
  readonly containers?: readonly Container[];
  readonly environmentVariables?: EnvironmentVariables;
  readonly fileSystemSnapshot?: FileSystemSnapshotOptions;
  /**
   * When `true`, services get no dedicated virtual address. `serviceUrls`
   * then report the sandbox's own address, which is reachable only from
   * inside its cluster and can change while the sandbox is running, so
   * re-read it (`inspect()`) instead of caching it. Who may connect is
   * unchanged. The backend rejects it with a `public` service that has no
   * endpoint, and only runners that support it are eligible. Omit to leave
   * it unset.
   */
  readonly headlessServices?: boolean;
  /** Registry credentials for pulling the primary container image. */
  readonly imagePullCredentials?: ImagePullCredentials;
  /**
   * Named scratch volumes and registered Volume mounts (entries with
   * `volumeId`). Mutually exclusive with `fileSystemSnapshot`. Must be
   * non-empty. `snapshot()` fails client-side when this process created more
   * than one scratch.
   */
  readonly volumes?: readonly (ScratchVolumeOptions | RegisteredVolumeOptions)[];
  readonly maxLifetimeSeconds?: Seconds;
  readonly mountedFiles?: MountedFiles;
  /**
   * Rules for a new NetworkConfig the backend creates for this sandbox and
   * deletes when it ends. Mutually exclusive with `networkConfigId`.
   */
  readonly network?: NetworkOptions;
  /**
   * Existing, unbound NetworkConfig to bind to this sandbox. It stays after
   * the sandbox ends and can be reused. Mutually exclusive with `network`.
   */
  readonly networkConfigId?: string;
  readonly objectStorageAccess?: SandboxObjectStorageAccess;
  /**
   * Placement pool, and the first mode tried when `placementSpillover` is set
   * (omitted, it defaults to the spillover's first mode). Non-empty
   * `runnerIds` require `"cks"` or no mode.
   */
  readonly placementMode?: PlacementMode;
  /**
   * Retry once in the other placement mode when the first cannot place the
   * sandbox: runner capacity exhausted, placement rejected or unsatisfiable,
   * no suitable, overloaded, or unavailable runner, or resources over the
   * first mode's ceiling. Auth, quota, other invalid requests, and timeouts
   * do not spill. The retry uses a new request ID; spilling to serverless
   * drops `runnerIds`, and `"serverless_then_cks"` rejects them.
   * `createRetryBudgetMs` applies to each mode separately; `timeoutMs` covers
   * both. Default `"strict"`.
   */
  readonly placementSpillover?: PlacementSpillover;
  readonly resources?: ResourceOptions;
  readonly runnerIds?: readonly string[];
  /**
   * Runtime-class pin (for example `"gvisor"`). The runner policy must allow
   * the value; a disallowed pin is rejected, never rewritten. Omit or `""` to
   * use the policy default.
   */
  readonly runtimeClass?: string;
  /** In-guest privilege for the primary container, clamped by runner policy. */
  readonly securityContext?: SecurityContext;
  readonly services?: readonly Service[];
  /**
   * Secret-store references to resolve server-side and inject as environment variables.
   *
   * Do not put secret values in `environmentVariables`, annotations, or tags.
   */
  readonly secrets?: Secrets;
  readonly tags?: readonly SandboxTag[];
  /**
   * Wait for the sandbox to reach `running` before resolving creation helpers.
   *
   * Defaults to `true`. Set to `false` only when you need a handle as soon as
   * the backend accepts the start request.
   */
  readonly waitUntilRunning?: boolean;
  /** Working directory for the primary container command. Omit or `""` for the image default. */
  readonly workingDir?: string;
}

/**
 * Overlays for `runFromTemplate`. Omitted options preserve template values
 * unless `containerImage` is supplied.
 *
 * Replacement is per field, not a merge. Empty top-level maps/lists mean
 * inherit, not clear, except `network: {}`, which replaces the template
 * network. See each property.
 */
export interface SandboxRunFromTemplateOptions
  extends RequestOptions, DataPlaneOptions, CreateRetryOptions {
  /**
   * Non-empty input replaces the complete template map; it does not merge
   * keys. Empty `{}` means inherit, not clear.
   */
  readonly annotations?: SandboxAnnotations;
  /**
   * Replaces the complete template container list with one `main` container.
   * All omitted container settings are cleared, including
   * `imagePullCredentials`. A template using private-image credentials works
   * only while its container is inherited unchanged. Replacement credentials
   * are not supported.
   */
  readonly containerImage?: string;
  /**
   * Requires `containerImage`. When replacing the container, omitted values
   * are not inherited from the template.
   */
  readonly command?: CommandInput;
  /**
   * Lookup name for the new sandbox. Not inherited from the template. Same
   * rules as `SandboxRunOptions.displayName`.
   */
  readonly displayName?: string;
  /**
   * A non-empty map becomes the replacement environment. Omitted or empty
   * produces an empty replacement environment when `containerImage` is set.
   * Empty `{}` without `containerImage` means inherit.
   */
  readonly environmentVariables?: EnvironmentVariables;
  /**
   * Requires `containerImage`. When replacing the container, supplying this
   * replaces spec volumes and the replacement container's mounts. Omitting it
   * keeps template volumes and drops mounts on the new container. Inherited
   * registered volumes that lose their mounts are rejected by Gateway;
   * inherited scratch volumes can remain unmounted.
   */
  readonly fileSystemSnapshot?: FileSystemSnapshotOptions;
  /**
   * Same meaning as `SandboxRunOptions.headlessServices`. Any defined value,
   * including `false`, replaces the template value; omit to inherit it.
   */
  readonly headlessServices?: boolean;
  /**
   * Requires `containerImage`. When replacing the container, supplying this
   * replaces spec volumes and the replacement container's mounts. Omitting it
   * keeps template volumes and drops mounts on the new container. Inherited
   * registered volumes that lose their mounts are rejected by Gateway;
   * inherited scratch volumes can remain unmounted. `volumes: []` is rejected.
   * Accepts scratch volumes and registered Volume mounts (entries with `volumeId`).
   */
  readonly volumes?: readonly (ScratchVolumeOptions | RegisteredVolumeOptions)[];
  /**
   * Non-zero replaces the template scalar. `0` means inherit, not clear.
   */
  readonly maxLifetimeSeconds?: Seconds;
  /**
   * Requires `containerImage`. When replacing the container, omitted values
   * are not inherited from the template.
   */
  readonly mountedFiles?: MountedFiles;
  /**
   * Any defined `network`, including `{}`, replaces the complete template
   * network. Omitted members are not inherited. Mutually exclusive with
   * `networkConfigId`.
   */
  readonly network?: NetworkOptions;
  /**
   * Existing, unbound NetworkConfig to bind instead of creating one from the
   * template network. Mutually exclusive with `network`.
   */
  readonly networkConfigId?: string;
  /**
   * Replaces the template's placement mode. Non-empty `runnerIds` require
   * `"cks"` or no mode.
   */
  readonly placementMode?: PlacementMode;
  /** Template sandboxes do not spill to another placement mode. */
  readonly placementSpillover?: "strict";
  /**
   * Requires `containerImage`. When replacing the container, omitted values
   * are not inherited from the template.
   */
  readonly resources?: ResourceOptions;
  /**
   * Non-empty input replaces the complete list. Empty `[]` means inherit,
   * not clear. Co-emits CKS mode on the wire.
   */
  readonly runnerIds?: readonly string[];
  /**
   * Non-empty input replaces the complete list. Empty `[]` means inherit,
   * not clear.
   */
  readonly services?: readonly Service[];
  /**
   * Requires `containerImage`. When replacing the container, omitted values
   * are not inherited from the template. `secrets: []` still requires
   * `containerImage`.
   */
  readonly secrets?: Secrets;
  /**
   * Non-empty input replaces the complete list. Empty `[]` means inherit,
   * not clear.
   */
  readonly tags?: readonly SandboxTag[];
  /**
   * Wait for the sandbox to reach `running` before resolving creation helpers.
   *
   * Defaults to `true`. Set to `false` only when you need a handle as soon as
   * the backend accepts the start request.
   */
  readonly waitUntilRunning?: boolean;
}

/**
 * Options for `runFromFile`. Volumes, published services, secrets, mounted
 * files, and container/image overlays are not fields here; those callers use
 * `create` / `run`.
 */
export interface SandboxRunFromFileOptions
  extends RequestOptions, DataPlaneOptions, CreateRetryOptions {
  /**
   * Compose service that is the sandbox primary. Must name a service in
   * `contents`. Required unless `control` is `"container_engine"`, where the
   * backend rejects it.
   */
  readonly primaryService?: string;
  /** Document type. Defaults to `"compose"`. */
  readonly fileType?: SandboxFileType;
  /**
   * Who controls the containers. Defaults to the platform. `"container_engine"`
   * runs the file as written under Docker Compose in a container named
   * `cws-engine`; exec, file, and log calls all reach `cws-engine`, where you
   * manage services with `docker compose`. Engine startup can take several
   * minutes, so pass an explicit `timeoutMs` and keep `maxLifetimeSeconds`
   * well above it.
   */
  readonly control?: SandboxControl;
  /**
   * Registry credentials for image pulls, one per registry. Valid with either
   * `control` value.
   */
  readonly imagePullCredentials?: readonly ImagePullCredentials[];
  /**
   * Per-service pullable image refs. Keys must be services in `contents`.
   * Use this when a service would otherwise need a build.
   */
  readonly imageOverrides?: Readonly<Record<string, string>>;
  /**
   * CPU and memory copied onto each service that omitted deploy resources.
   * Per container, not a project budget. GPU is not supported.
   */
  readonly defaultResources?: ResourceOptions;
  readonly annotations?: SandboxAnnotations;
  /** Lookup name for the new sandbox. Same rules as `SandboxRunOptions.displayName`. */
  readonly displayName?: string;
  readonly maxLifetimeSeconds?: Seconds;
  readonly network?: NetworkOptions;
  readonly objectStorageAccess?: SandboxObjectStorageAccess;
  /** Placement pool. Non-empty `runnerIds` require `"cks"` or no mode. */
  readonly placementMode?: PlacementMode;
  /** Compose sandboxes do not spill to another placement mode. */
  readonly placementSpillover?: "strict";
  /** Non-empty input pins CKS runners. */
  readonly runnerIds?: readonly string[];
  /**
   * Idempotency key that makes an ambiguous create error (for example a
   * timeout or dropped connection) safe to retry: repeating the same request
   * with the same key returns the original sandbox instead of creating
   * another. The same key with different `contents` bytes (even whitespace) is
   * rejected with `CWSANDBOX_REQUEST_ID_CONFLICT`. After a readiness failure
   * the SDK may already have stopped the sandbox, so retry with a new key, or
   * pass `waitUntilRunning: false` and call `wait()` yourself. Defaults to a
   * fresh UUID per call.
   */
  readonly requestId?: string;
  readonly tags?: readonly SandboxTag[];
  /**
   * Wait for the sandbox to reach `running` before resolving creation helpers.
   *
   * Defaults to `true`. Set to `false` only when you need a handle as soon as
   * the backend accepts the start request.
   */
  readonly waitUntilRunning?: boolean;
}

export interface StopOptions extends RequestOptions {
  /**
   * Seconds to wait for a graceful shutdown. Defaults to 10. Pass `0` to kill
   * immediately. Standalone `delete()` does not use this default. With
   * `snapshotOnStop`, the grace period starts after the snapshot is taken.
   */
  readonly gracefulShutdownSeconds?: Seconds;
  /**
   * When true, treat a missing sandbox (gRPC `NOT_FOUND` or trusted
   * `CWSANDBOX_SANDBOX_NOT_FOUND`) as success. Defaults to `false`. With
   * `snapshotOnStop`, a missing sandbox throws
   * `CWSandboxSnapshotOnStopConflictError` instead.
   */
  readonly missingOk?: boolean;
  /**
   * Snapshot the sandbox's scratch volumes before it shuts down, then read
   * the ID from `sandbox.fileSystemSnapshotId`. Throws
   * `CWSandboxSnapshotOnStopConflictError` rather than stopping without a
   * snapshot when the sandbox is already stopping or stopped, or when a plain
   * `stop()` on this handle is in flight or was accepted. Defaults to `false`.
   */
  readonly snapshotOnStop?: boolean;
  /**
   * Visibility for every snapshot taken at shutdown. Requires `snapshotOnStop: true`.
   * Defaults to "tenant_org" even after restore. Only the sandbox owner can choose "user".
   */
  readonly snapshotScope?: ResourceScope;
  /**
   * With `snapshotOnStop`, wait for the snapshot to be ready (up to 600s)
   * before waiting for the sandbox to stop; a failed snapshot throws.
   * Defaults to `true`. Only valid with `snapshotOnStop: true`.
   */
  readonly waitForSnapshot?: boolean;
  /**
   * With `snapshotOnStop`, a key that makes a repeated stop return the
   * original snapshot instead of taking another. Only valid with
   * `snapshotOnStop: true`.
   */
  readonly requestId?: string;
}

export interface DeleteOptions extends RequestOptions {
  /**
   * When true, treat a missing sandbox (gRPC `NOT_FOUND` or trusted
   * `CWSANDBOX_SANDBOX_NOT_FOUND`) as success. Defaults to `false`.
   */
  readonly missingOk?: boolean;
}

/** Options for `SandboxClient.purge`. Pass non-empty `tags` or `purgeAll: true`, not both. */
export interface PurgeOptions extends RequestOptions {
  /** Purge sandboxes that carry all of these tags. Required unless `purgeAll` is true. */
  readonly tags?: readonly SandboxTag[];
  /**
   * Purge every active sandbox in scope. Cannot be combined with `tags`. For a
   * caller with the `sandbox_admin` permission this includes other people's
   * sandboxes; prefer unique tags and a `dryRun` first.
   */
  readonly purgeAll?: boolean;
  /** Count the sandboxes that would be purged and stop nothing. */
  readonly dryRun?: boolean;
}

export interface PurgeResult {
  /**
   * Sandboxes this call stopped. On a dry run, the number it would stop.
   * Sandboxes that were already stopping, or that ended on their own during
   * the call, are not counted.
   */
  readonly purgeCount: number;
  /** Matched sandboxes that could not be stopped. Empty on a dry run. */
  readonly failedSandboxIds: readonly SandboxId[];
  /**
   * The subset of `failedSandboxIds` whose failure was transient. The SDK does
   * not retry them; purge again with the same tags to try once more.
   */
  readonly retryableFailedSandboxIds: readonly SandboxId[];
}

export interface ListSandboxesOptions extends RequestOptions {
  readonly pageSize?: number;
  readonly pageToken?: string;
  readonly runnerIds?: readonly string[];
  /**
   * When true, include terminal sandboxes (completed, failed, terminated).
   * Listing defaults to active-only.
   */
  readonly showTerminated?: boolean;
  readonly status?: SandboxStatus;
  readonly tags?: readonly SandboxTag[];
  /** Only sandboxes attached to any of these registered Volume IDs. */
  readonly volumeIds?: readonly string[];
}

/**
 * Options for `SandboxClient.listSandboxes()` and `SandboxClient.listAll()`.
 *
 * Omits `pageToken` because the helper owns pagination. `timeoutMs` is a
 * wall-clock budget across all pages (default 300s), not a per-page RPC timeout.
 */
export type SandboxListOptions = Omit<ListSandboxesOptions, "pageToken"> & DataPlaneOptions;

export interface SandboxExposedPort {
  readonly name?: string;
  readonly port: number;
  readonly protocol?: ServiceProtocol;
}

export type SandboxResourceSpec = ResourceSpec;

/** Observed state of one container. The sandbox `status` stays primary-owned. */
export interface SandboxContainerStatus {
  readonly name: string;
  readonly status: SandboxStatus;
  /** Set only once the container is `completed`, `failed`, or `terminated`. */
  readonly exitCode?: number;
  readonly restartCount: number;
}

/** Client-side counters for `exec()` / `commands.run()` calls on one handle. */
export interface SandboxExecStats {
  readonly execCount: number;
  readonly execCompletedOk: number;
  /** Non-zero exits without `check: true`. */
  readonly execCompletedNonzero: number;
  /** Calls that threw, including a `check: true` non-zero exit. */
  readonly execFailures: number;
}

export interface SandboxMetadata {
  /** Server creation time, distinct from the container start time. */
  readonly createdAt?: Date;
  readonly tags?: readonly SandboxTag[];
  /**
   * Who controls the sandbox's containers, as reported by the backend. Omitted
   * when the backend does not report it.
   */
  readonly control?: SandboxControl;
  readonly attachedVolumeIds?: readonly string[];
  readonly containerStatuses?: readonly SandboxContainerStatus[];
  /**
   * Container spec echoed by the backend. `primary` is set on the primary
   * (the first row when none is flagged), so the list is a valid `containers`
   * create option, except on engine sandboxes (`control === "container_engine"`):
   * they echo one image-less `cws-engine` row that cannot be sent back to
   * create. Fields the SDK's `Container` type does not model are omitted.
   */
  readonly containers?: readonly Container[];
  /** Lookup name set at create. Omitted when the sandbox has none. */
  readonly displayName?: string;
  readonly dnsEgressNames?: readonly string[];
  readonly effectiveEgress?: readonly EffectiveEgressRule[];
  readonly effectiveIngress?: readonly EffectiveIngressRule[];
  /**
   * Runtime class the runner assigned. `"<node-default>"` means no
   * RuntimeClass (the node's default runtime).
   */
  readonly effectiveRuntimeClass?: string;
  /** Port-53 DNS mode in effect. Omitted when the backend does not report it. */
  readonly effectiveDnsEgress?: DnsEgressMode;
  readonly exitCode?: number;
  readonly exposedPorts?: readonly SandboxExposedPort[];
  /**
   * Whether services have no dedicated virtual address, echoed from the
   * spec. When `true`, `serviceUrls` can change while the sandbox is running.
   */
  readonly headlessServices?: boolean;
  /** NetworkConfig bound to this sandbox. Absent on backends without NetworkConfig. */
  readonly networkConfigId?: string;
  readonly resourceLimits?: SandboxResourceSpec;
  readonly resourceRequests?: SandboxResourceSpec;
  readonly runnerGroupId?: string;
  readonly runnerId?: string;
  readonly sandboxId: SandboxId;
  readonly serviceAddresses?: readonly TlsPassthroughEndpointStatus[];
  readonly serviceEndpoints?: readonly HttpsEndpointStatus[];
  readonly serviceUrls?: readonly ServiceUrl[];
  readonly startedAt?: Date;
  readonly status?: SandboxStatus;
  readonly statusReason?: string;
}

export interface SandboxInfo extends SandboxMetadata {
  readonly status: SandboxStatus;
}

export interface ListSandboxesResult {
  readonly nextPageToken?: string;
  readonly sandboxes: readonly SandboxInfo[];
}

export interface StartSandboxResult extends SandboxMetadata {
  /**
   * Create-only share token for `auth: "share_token"` HTTPS URLs. Get, list,
   * and `fromId` omit it. A live handle keeps a create-time value across
   * `wait` / `inspect`.
   */
  readonly endpointShareToken?: string;
}

export interface GetSandboxResult extends SandboxMetadata {
  readonly status: SandboxStatus;
}

/** Public instance interface returned by client factories. */
export interface Sandbox {
  readonly commands: SandboxCommands;
  readonly files: SandboxFiles;
  readonly logs: SandboxLogs;
  readonly sandboxId: SandboxId;
  readonly createdAt: Date | undefined;
  readonly tags: readonly SandboxTag[];
  /**
   * Who controls the sandbox's containers, from the latest backend response
   * that reported it. `undefined`, `"unspecified"`, and `"platform"` all mean
   * platform control, so compare against `"container_engine"`.
   */
  readonly control: SandboxControl | undefined;
  readonly attachedVolumeIds?: readonly string[] | undefined;
  readonly containerStatuses?: readonly SandboxContainerStatus[] | undefined;
  /**
   * Container spec from the latest backend response that reported it. See
   * `SandboxMetadata.containers` for when it can be passed back to create.
   */
  readonly containers?: readonly Container[] | undefined;
  /** Lookup name set at create, or `undefined` when the sandbox has none. */
  readonly displayName?: string | undefined;
  readonly dnsEgressNames: readonly string[] | undefined;
  readonly effectiveEgress?: readonly EffectiveEgressRule[] | undefined;
  readonly effectiveIngress?: readonly EffectiveIngressRule[] | undefined;
  readonly effectiveRuntimeClass?: string | undefined;
  /** Port-53 DNS mode from the latest backend response that reported it. */
  readonly effectiveDnsEgress: DnsEgressMode | undefined;
  readonly endpointShareToken?: string | undefined;
  /**
   * Exec counters for this handle. Optional only so existing `Sandbox`
   * implementations keep compiling; SDK handles always set it.
   */
  readonly execStats?: SandboxExecStats;
  readonly exitCode: number | undefined;
  readonly exposedPorts: readonly SandboxExposedPort[] | undefined;
  /** `SandboxMetadata.headlessServices` from the latest backend response that reported it. */
  readonly headlessServices?: boolean | undefined;
  readonly networkConfigId: string | undefined;
  readonly resourceLimits: SandboxResourceSpec | undefined;
  readonly resourceRequests: SandboxResourceSpec | undefined;
  readonly runnerGroupId: string | undefined;
  readonly runnerId: string | undefined;
  readonly serviceAddresses: readonly TlsPassthroughEndpointStatus[] | undefined;
  readonly serviceEndpoints: readonly HttpsEndpointStatus[] | undefined;
  readonly serviceUrls: readonly ServiceUrl[] | undefined;
  readonly startedAt: Date | undefined;
  readonly status: SandboxStatus | undefined;
  readonly statusReason: string | undefined;
  /** Client time when this handle last applied a backend status response. */
  readonly statusUpdatedAt?: Date | undefined;
  /**
   * Snapshot taken by `stop({ snapshotOnStop: true })` on this handle, set
   * once the stop request is accepted. `undefined` otherwise.
   */
  readonly fileSystemSnapshotId?: string | undefined;
  exec(command: CommandInput, options?: ExecOptions): Promise<ProcessResult>;
  inspect(options?: RequestOptions): Promise<GetSandboxResult>;
  getStatus(options?: RequestOptions): Promise<SandboxStatus>;
  shell(options?: ShellOptions): Promise<TerminalSession>;
  wait(options?: WaitOptions): Promise<Sandbox>;
  /**
   * Snapshot the sandbox's scratch volume and wait until READY or FAILED.
   *
   * Returns the READY Get record (not only the ID). Default `timeoutMs` is 600s
   * (plus 5s internal observation slack). Snapshots outlive sandbox stop/delete;
   * call `client.deleteSnapshot` to remove them. Inspect without waiting with
   * `client.getSnapshot` / `client.listSnapshots`.
   *
   * One inherited scratch (for example after `runFromTemplate` with no volume
   * overlay) can infer the volume. Multiple inherited scratches are a backend
   * error.
   */
  snapshot(options?: SnapshotOptions): Promise<FileSystemSnapshotResult>;
  stop(options?: StopOptions): Promise<void>;
  delete(options?: DeleteOptions): Promise<void>;
  /**
   * Update this sandbox's NetworkConfig and apply it to the running sandbox.
   * Fields not in the update mask keep their current value (see
   * `UpdateNetworkConfigOptions.updateMask`). A sandbox still starting is
   * waited on by the backend, bounded by `timeoutMs`.
   *
   * Refreshes cached fields such as `dnsEgressNames` and
   * `effectiveDnsEgress` afterwards. Throws
   * `CWSandboxValidationError` when the sandbox has no NetworkConfig, or when
   * writing `egress` would drop rules this SDK cannot represent.
   */
  updateNetwork(
    network: NetworkOptions,
    options?: UpdateNetworkConfigOptions,
  ): Promise<NetworkConfigResult>;
  /**
   * Get a short-lived download link for the log of a Compose service build
   * that failed during `runFromFile`. A failed build ends the sandbox
   * `failed` with a `statusReason` starting with `build_`. Logs stay
   * available for 24 hours after the build failed, also after the sandbox is
   * stopped or deleted. Each call returns a fresh link.
   *
   * Throws `CWSandboxValidationError` for an empty `service`. Server errors
   * keep their AIP-193 `reason`: `CWSANDBOX_BUILD_LOGS_NOT_FOUND` is
   * `CWSandboxNotFoundError` (no failed build the caller can see for this
   * sandbox and service, also while the build is still running);
   * `CWSANDBOX_BUILD_LOGS_PENDING` is `CWSandboxUnavailableError` with
   * `retryDelayMs` (not retried automatically);
   * `CWSANDBOX_BUILD_LOGS_UNAVAILABLE` (`metadata` may carry
   * `capture_error` and `archive_error`), `CWSANDBOX_BUILD_LOGS_EXPIRED`, and
   * `CWSANDBOX_NOT_IMPLEMENTED` (the deployment does not build Compose
   * services) are `CWSandboxTransportError`.
   */
  getBuildLogs(service: string, options?: RequestOptions): Promise<BuildLogs>;
  [Symbol.asyncDispose](): Promise<void>;
}
