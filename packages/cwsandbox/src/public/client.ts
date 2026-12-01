// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/** Re-exported to break circular imports: SandboxList lives in runtime. */
import type { SandboxList } from "../runtime/sandbox-list.js";
import type { CommandInput } from "./commands.js";
import type { RequestOptions } from "./common.js";
import type { GetRunnerOptions, ListRunnersOptions, RunnerInfo } from "./discovery.js";
import type {
  CreateNetworkConfigOptions,
  DeleteNetworkConfigOptions,
  ListNetworkConfigsOptions,
  NetworkConfigResult,
  UpdateNetworkConfigOptions,
} from "./network-config.js";
import type { NetworkOptions } from "./network.js";
import type {
  DeleteOptions,
  DeleteSnapshotOptions,
  FileSystemSnapshotResult,
  FromIdOptions,
  GetSandboxResult,
  ListSandboxesOptions,
  ListSandboxesResult,
  ListSnapshotsOptions,
  PurgeOptions,
  PurgeResult,
  Sandbox,
  SandboxId,
  SandboxListOptions,
  SandboxFileContents,
  SandboxRunFromFileOptions,
  SandboxRunFromTemplateOptions,
  SandboxRunOptions,
} from "./sandbox.js";
import type {
  FileSystemSnapshotBucketConfig,
  SetSnapshotBucketConfigOptions,
} from "./snapshot-bucket.js";
import type {
  CreateVolumeOptions,
  DeleteVolumeOptions,
  ListVolumesOptions,
  UpdateVolumeOptions,
  VolumeResult,
  WaitUntilVolumeReadyOptions,
} from "./volume.js";

export type WithSandboxCallback<TResult> = (sandbox: Sandbox) => Promise<TResult> | TResult;

/** Public interface returned by all CWSandbox client factories. */
export interface SandboxClient {
  /**
   * Waits for `running` by default. If creation returns an accepted sandbox but
   * the readiness wait rejects (failure, `timeoutMs`, or abort), the SDK
   * best-effort stops it and rethrows the original readiness error. Cleanup
   * does not use the caller's `signal`, so the rejection can arrive up to about
   * 30 seconds later. `waitUntilRunning: false` returns immediately after
   * accept with no automatic cleanup.
   */
  create(options?: SandboxRunOptions): Promise<Sandbox>;
  /**
   * Runs `command` and waits for `running` by default. If creation returns an
   * accepted sandbox but the readiness wait rejects (failure, `timeoutMs`, or
   * abort), the SDK best-effort stops it and rethrows the original readiness
   * error. Cleanup does not use the caller's `signal`, so the rejection can
   * arrive up to about 30 seconds later. `waitUntilRunning: false` returns
   * immediately after accept with no automatic cleanup.
   */
  run(command: CommandInput, options?: SandboxRunOptions): Promise<Sandbox>;
  /**
   * Accepts a sandbox UUID or the `displayName` of an active sandbox. A name
   * does not match a terminal sandbox; use its UUID. Use the returned
   * `sandboxId` afterwards, since a name can be reused once its sandbox ends.
   */
  get(sandboxIdOrName: string, options?: RequestOptions): Promise<GetSandboxResult>;
  /**
   * Adopts a sandbox by UUID or by the `displayName` of an active sandbox. The
   * handle uses the resolved UUID for every later call.
   */
  fromId(sandboxIdOrName: string, options?: FromIdOptions): Promise<Sandbox>;
  list(options?: ListSandboxesOptions): Promise<ListSandboxesResult>;
  listSandboxes(options?: SandboxListOptions): SandboxList;
  listAll(options?: SandboxListOptions): Promise<readonly Sandbox[]>;
  delete(sandboxId: SandboxId, options?: DeleteOptions): Promise<void>;
  /**
   * Stops every active sandbox that matches, in one call. Pass exactly one
   * selector: non-empty `tags` (a sandbox must carry all of them) or
   * `purgeAll: true`. Neither or both throws `CWSandboxValidationError` before
   * any request is sent.
   *
   * Scope matches `list`: active sandboxes in the caller's organization,
   * limited to the caller's own sandboxes unless the caller has the
   * `sandbox_admin` permission, which extends it to every user's sandboxes in
   * the organization. Sandboxes that are already stopping are skipped and not
   * counted.
   *
   * **Warning:** `purgeAll: true` stops every active sandbox in scope, other
   * people's included for a `sandbox_admin` caller. Prefer unique tags and run
   * with `dryRun: true` first.
   *
   * Resolves once the server has asked each matched sandbox to stop. Stopping
   * is best effort; failures are listed in the result. The SDK never retries a
   * purge. If the call rejects, some sandboxes may already be stopping and
   * there is no partial result; call again with the same selector.
   */
  purge(options: PurgeOptions): Promise<PurgeResult>;
  getSnapshot(snapshotId: string, options?: RequestOptions): Promise<FileSystemSnapshotResult>;
  listSnapshots(options?: ListSnapshotsOptions): Promise<readonly FileSystemSnapshotResult[]>;
  deleteSnapshot(snapshotId: string, options?: DeleteSnapshotOptions): Promise<void>;
  /** Read the organization's snapshot bucket settings. */
  getSnapshotBucketConfig(options?: RequestOptions): Promise<FileSystemSnapshotBucketConfig>;
  /**
   * Replace the organization's snapshot bucket settings, for every user in the
   * organization. Admin only. `bucketName: ""` switches back to the
   * CoreWeave-managed bucket.
   */
  setSnapshotBucketConfig(
    options: SetSnapshotBucketConfigOptions,
  ): Promise<FileSystemSnapshotBucketConfig>;
  /**
   * Create a reusable NetworkConfig. Bind it with
   * `create({ networkConfigId })`; one sandbox at a time.
   *
   * @param networkConfigId Caller-chosen, org-unique id
   *   (`^[a-z][a-z0-9-]{2,62}$`, not starting with `nc-`). Format validation is
   *   performed by the backend.
   */
  createNetworkConfig(
    networkConfigId: string,
    options?: CreateNetworkConfigOptions,
  ): Promise<NetworkConfigResult>;
  getNetworkConfig(networkConfigId: string, options?: RequestOptions): Promise<NetworkConfigResult>;
  /** Lists every page. */
  listNetworkConfigs(options?: ListNetworkConfigsOptions): Promise<readonly NetworkConfigResult[]>;
  /**
   * Update a NetworkConfig. An unbound config only stores the change. A bound
   * config also applies it to its running sandbox before returning; see
   * `Sandbox.updateNetwork`.
   */
  updateNetworkConfig(
    networkConfigId: string,
    network: NetworkOptions,
    options?: UpdateNetworkConfigOptions,
  ): Promise<NetworkConfigResult>;
  /** Fails with `CWSandboxNetworkConfigInUseError` while a running sandbox uses it. */
  deleteNetworkConfig(networkConfigId: string, options?: DeleteNetworkConfigOptions): Promise<void>;
  /**
   * Create a Volume that sandboxes mount with `volumes: [{ volumeId, ... }]`.
   * Returns at once in `validating`; call `waitUntilVolumeReady` before
   * mounting. `options.source` picks platform-managed storage or an existing
   * claim on one of your runners.
   *
   * @param volumeId Caller-chosen, org-unique name (`^[a-z][a-z0-9-]{2,62}$`,
   *   checked by the backend). It is how the Volume is referenced afterwards.
   */
  createVolume(volumeId: string, options: CreateVolumeOptions): Promise<VolumeResult>;
  getVolume(volumeId: string, options?: RequestOptions): Promise<VolumeResult>;
  /** Lists every page. */
  listVolumes(options?: ListVolumesOptions): Promise<readonly VolumeResult[]>;
  /** Only `description` is mutable; the source and `readOnly` are fixed at create. */
  updateVolume(volumeId: string, options: UpdateVolumeOptions): Promise<VolumeResult>;
  /**
   * Delete a Volume. Managed storage and its data are removed once the delete
   * is accepted; a registered PVC keeps its claim and data. Fails with
   * `CWSandboxVolumeInUseError` while the Volume is still in use.
   */
  deleteVolume(volumeId: string, options?: DeleteVolumeOptions): Promise<void>;
  /** Re-check the backing store and refresh the Volume's state. */
  validateVolume(volumeId: string, options?: RequestOptions): Promise<VolumeResult>;
  /**
   * Poll until the Volume is `ready`. Rejects with `CWSandboxTimeoutError` on
   * the deadline and with `CWSandboxTransportError` carrying `stateReason`
   * if the Volume reaches `error`.
   */
  waitUntilVolumeReady(
    volumeId: string,
    options?: WaitUntilVolumeReadyOptions,
  ): Promise<VolumeResult>;
  /**
   * Lists every page of runners visible to your organization. Filters other
   * than `minAvailable*` are applied by the server.
   */
  listRunners(options?: ListRunnersOptions): Promise<readonly RunnerInfo[]>;
  /**
   * Gets one runner with live resources when your organization owns it.
   * Throws `CWSandboxNotFoundError` when the runner is unknown or not visible.
   */
  getRunner(runnerId: string, options: GetRunnerOptions): Promise<RunnerInfo>;
  /**
   * Starts a sandbox like `create` / `run` and always stops it after the
   * callback returns or throws. A readiness failure (including abort or
   * `timeoutMs`) stops the sandbox, skips the callback, and can reject up to
   * about 30 seconds later while cleanup runs.
   */
  withSandbox<TResult>(
    callback: WithSandboxCallback<TResult>,
    options?: SandboxRunOptions,
  ): Promise<TResult>;
  /**
   * Starts a sandbox like `create` / `run` and always stops it after the
   * callback returns or throws. A readiness failure (including abort or
   * `timeoutMs`) stops the sandbox, skips the callback, and can reject up to
   * about 30 seconds later while cleanup runs.
   */
  withSandbox<TResult>(
    command: CommandInput,
    callback: WithSandboxCallback<TResult>,
    options?: SandboxRunOptions,
  ): Promise<TResult>;
  /**
   * Starts from an organization template. Omitted options preserve template
   * values unless `containerImage` is supplied.
   *
   * Non-empty top-level collections replace template values. Empty top-level
   * collections/maps (`tags: []`, `services: []`, `annotations: {}`,
   * `runnerIds: []`) mean "no override," not "clear." `maxLifetimeSeconds: 0`
   * similarly preserves the template. There is no general clear-to-empty
   * operation on this surface.
   *
   * Once `containerImage` is supplied, the entire container list is replaced
   * with one `main` container. Omitted or empty container fields result in
   * empty/default values rather than inheritance.
   *
   * If creation returns an accepted sandbox but the readiness wait rejects, the
   * SDK best-effort stops it and rethrows the original readiness error.
   * `waitUntilRunning: false` returns immediately after accept with no
   * automatic cleanup.
   *
   * @param templateId Non-empty organization-scoped UUID. Format validation is
   *   performed by the backend.
   */
  runFromTemplate(templateId: string, options?: SandboxRunFromTemplateOptions): Promise<Sandbox>;
  /**
   * Starts from an organization template and always stops the sandbox after the
   * callback returns or throws. A callback error is rethrown; a cleanup failure
   * after a successful callback is thrown; a cleanup failure after a callback
   * or readiness error does not replace that error.
   *
   * Overlay semantics match `runFromTemplate`. The helper accepts the sandbox
   * first, then waits (unless `waitUntilRunning: false`) before the callback so
   * a readiness failure still `stop`s and the callback is not run.
   *
   * @param templateId Non-empty organization-scoped UUID. Format validation is
   *   performed by the backend.
   */
  withSandboxFromTemplate<TResult>(
    templateId: string,
    callback: WithSandboxCallback<TResult>,
    options?: SandboxRunFromTemplateOptions,
  ): Promise<TResult>;
  /**
   * Starts from a Compose file. `contents` is a filesystem path (`string`) or
   * raw file bytes (`Uint8Array`). A string is always opened as a path;
   * encode Compose text with `new TextEncoder().encode(...)`. Bytes are sent
   * as-is, so whitespace is part of the request. The file is capped at 256 KiB.
   *
   * Compose is pull-only. Images must already be pullable or supplied in
   * `imageOverrides`; pass `imagePullCredentials` for private registries.
   * Leftover `build:` is not implemented. `primaryService` must name a
   * service in the file unless `control` is `"container_engine"`, which runs
   * the file as written under Docker Compose in a `cws-engine` container.
   *
   * This surface does not accept volumes, published services, secrets,
   * mounted files, or container/image overlays. Use `create` / `run` for
   * those. CPU and memory may be set with `defaultResources` (no GPU).
   *
   * If creation returns an accepted sandbox but the readiness wait rejects, the
   * SDK best-effort stops it and rethrows the original readiness error.
   * `waitUntilRunning: false` returns immediately after accept with no
   * automatic cleanup.
   */
  runFromFile(contents: SandboxFileContents, options: SandboxRunFromFileOptions): Promise<Sandbox>;
  /**
   * Starts from a Compose file and always stops the sandbox after the callback
   * returns or throws. A callback error is rethrown; a cleanup failure after a
   * successful callback is thrown; a cleanup failure after a callback or
   * readiness error does not replace that error.
   *
   * Overlay semantics match `runFromFile`. The helper accepts the sandbox
   * first, then waits (unless `waitUntilRunning: false`) before the callback so
   * a readiness failure still `stop`s and the callback is not run.
   */
  withSandboxFromFile<TResult>(
    contents: SandboxFileContents,
    callback: WithSandboxCallback<TResult>,
    options: SandboxRunFromFileOptions,
  ): Promise<TResult>;
}
