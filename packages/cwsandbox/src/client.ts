// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { DEFAULT_KEEP_ALIVE_COMMAND } from "./defaults.js";
import { normalizeCommand } from "./internal/commands.js";
import { ignoreMissingSandbox } from "./internal/delete.js";
import { readFromFileContents } from "./internal/from-file-contents.js";
import { validateContainersOption } from "./internal/validation/containers.js";
import { scratchVolumeNamesFromRunOptions } from "./internal/validation/file-system-snapshot.js";
import {
  validateDeleteOptions,
  validateDeleteSnapshotOptions,
  validateDataPlaneMode,
  validateListSandboxesOptions,
  validatePurgeOptions,
  validateRequestOptions,
  validateSandboxRunFromFileOptions,
  validateSandboxRunFromTemplateOptions,
  validateSandboxRunOptions,
} from "./internal/validation/index.js";
import type { SandboxClient as SandboxClientInterface } from "./public/client.js";
import type { CommandInput } from "./public/commands.js";
import type { RequestOptions } from "./public/common.js";
import type { DataPlaneMode } from "./public/data-plane.js";
import type { GetRunnerOptions, ListRunnersOptions, RunnerInfo } from "./public/discovery.js";
import type {
  CreateNetworkConfigOptions,
  DeleteNetworkConfigOptions,
  ListNetworkConfigsOptions,
  NetworkConfigResult,
  UpdateNetworkConfigOptions,
} from "./public/network-config.js";
import type { NetworkOptions } from "./public/network.js";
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
  Sandbox as PublicSandbox,
  SandboxFileContents,
  SandboxId,
  SandboxInfo,
  SandboxListOptions,
  SandboxRunFromFileOptions,
  SandboxRunFromTemplateOptions,
  SandboxRunOptions,
} from "./public/sandbox.js";
import type {
  FileSystemSnapshotBucketConfig,
  SetSnapshotBucketConfigOptions,
} from "./public/snapshot-bucket.js";
import type {
  CreateVolumeOptions,
  DeleteVolumeOptions,
  ListVolumesOptions,
  UpdateVolumeOptions,
  VolumeResult,
  WaitUntilVolumeReadyOptions,
} from "./public/volume.js";
import { getRunnerRecord, listRunnerRecords } from "./runtime/discovery.js";
import {
  createNetworkConfigRecord,
  deleteNetworkConfigRecord,
  getNetworkConfigRecord,
  listNetworkConfigRecords,
  updateNetworkConfigRecord,
} from "./runtime/network-config.js";
import { SandboxList } from "./runtime/sandbox-list.js";
import {
  getSnapshotBucketConfigRecord,
  setSnapshotBucketConfigRecord,
} from "./runtime/snapshot-bucket.js";
import { getSnapshotRecord, listSnapshotRecords } from "./runtime/snapshot-inspect.js";
import {
  createVolumeRecord,
  deleteVolumeRecord,
  getVolumeRecord,
  listVolumeRecords,
  updateVolumeRecord,
  validateVolumeRecord,
  waitUntilVolumeReady,
} from "./runtime/volume.js";
import { Sandbox as SandboxImpl } from "./sandbox.js";
import type { SandboxTransport } from "./transport.js";
import type { FileAdapter } from "./transport/file-adapter.js";

/** Wall-clock budget for best-effort stop after a failed readiness wait. */
const READINESS_CLEANUP_TIMEOUT_MS = 30_000;

export interface SandboxClientOptions {
  readonly dataPlaneMode?: DataPlaneMode;
  readonly fileAdapter: FileAdapter;
  readonly transport: SandboxTransport;
}

export type WithSandboxCallback<TResult> = (sandbox: PublicSandbox) => Promise<TResult> | TResult;

export class SandboxClient implements SandboxClientInterface {
  private readonly transport: SandboxTransport;
  private readonly fileAdapter: FileAdapter;
  private readonly dataPlaneMode: DataPlaneMode;

  public constructor(options: SandboxClientOptions) {
    validateDataPlaneMode(options.dataPlaneMode);
    this.transport = options.transport;
    this.fileAdapter = options.fileAdapter;
    this.dataPlaneMode = options.dataPlaneMode ?? "auto";
  }

  public async create(options: SandboxRunOptions = {}): Promise<PublicSandbox> {
    // Each container's command is its own; the keep-alive only fills in for a single image.
    return this.start(
      options.containers === undefined ? DEFAULT_KEEP_ALIVE_COMMAND : undefined,
      options,
    );
  }

  /**
   * If creation returns an accepted sandbox but the readiness wait rejects, the
   * SDK best-effort stops it (without the caller's abort signal) and rethrows
   * the original readiness error. `waitUntilRunning: false` returns immediately
   * after accept with no automatic cleanup. `create` delegates here.
   */
  public async run(command: CommandInput, options: SandboxRunOptions = {}): Promise<PublicSandbox> {
    return this.start(command, options);
  }

  private async start(
    command: CommandInput | undefined,
    options: SandboxRunOptions,
  ): Promise<PublicSandbox> {
    const transport = this.transport;
    const fileAdapter = this.fileAdapter;
    const normalizedCommand = command === undefined ? undefined : normalizeCommand(command);
    validateSandboxRunOptions(options);
    validateContainersOption(options, command !== undefined);
    const { dataPlaneMode, waitUntilRunning, ...startOptions } = options;
    const startupPollStartedAt = Date.now();
    const result = await transport.start({
      ...startOptions,
      ...(normalizedCommand === undefined ? {} : { command: normalizedCommand }),
    });
    const scratchVolumeNames = scratchVolumeNamesFromRunOptions(options);

    const sandbox = new SandboxImpl({
      fileAdapter,
      dataPlaneMode: dataPlaneMode ?? this.dataPlaneMode,
      metadata: result,
      sandboxId: result.sandboxId,
      startupPollStartedAt,
      transport,
      ...(scratchVolumeNames === undefined ? {} : { scratchVolumeNames }),
    });

    if (waitUntilRunning !== false) {
      try {
        await sandbox.wait(waitRequestOptions(options));
      } catch (error) {
        await this.stopAfterFailedReadiness(sandbox);
        throw error;
      }
    }

    return sandbox;
  }

  /**
   * Starts from an organization template. Omitted options preserve template
   * values unless `containerImage` is supplied.
   *
   * If creation returns an accepted sandbox but the readiness wait rejects, the
   * SDK best-effort stops it (without the caller's abort signal) and rethrows
   * the original readiness error. `waitUntilRunning: false` returns immediately
   * after accept with no automatic cleanup.
   *
   * @param templateId Non-empty organization-scoped UUID. Format validation is
   *   performed by the backend.
   */
  public async runFromTemplate(
    templateId: string,
    options: SandboxRunFromTemplateOptions = {},
  ): Promise<PublicSandbox> {
    const transport = this.transport;
    const fileAdapter = this.fileAdapter;
    validateSandboxRunFromTemplateOptions(templateId, options);
    const { command, dataPlaneMode, waitUntilRunning, ...startOptions } = options;
    const startupPollStartedAt = Date.now();
    const result = await transport.startFromTemplate({
      ...startOptions,
      templateId,
      ...(command === undefined ? {} : { command: normalizeCommand(command) }),
    });
    const scratchVolumeNames = scratchVolumeNamesFromRunOptions(options);

    const sandbox = new SandboxImpl({
      fileAdapter,
      dataPlaneMode: dataPlaneMode ?? this.dataPlaneMode,
      metadata: result,
      sandboxId: result.sandboxId,
      startupPollStartedAt,
      transport,
      ...(scratchVolumeNames === undefined ? {} : { scratchVolumeNames }),
    });

    if (waitUntilRunning !== false) {
      try {
        await sandbox.wait(waitRequestOptions(options));
      } catch (error) {
        await this.stopAfterFailedReadiness(sandbox);
        throw error;
      }
    }

    return sandbox;
  }

  /**
   * Starts from a Compose file. `contents` is a filesystem path (`string`) or
   * raw file bytes (`Uint8Array`). A string is always opened as a path.
   *
   * If creation returns an accepted sandbox but the readiness wait rejects, the
   * SDK best-effort stops it (without the caller's abort signal) and rethrows
   * the original readiness error. `waitUntilRunning: false` returns immediately
   * after accept with no automatic cleanup.
   */
  public async runFromFile(
    contents: SandboxFileContents,
    options: SandboxRunFromFileOptions,
  ): Promise<PublicSandbox> {
    const transport = this.transport;
    const fileAdapter = this.fileAdapter;
    validateSandboxRunFromFileOptions(contents, options);
    const contentsBytes = await readFromFileContents(contents, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    const { dataPlaneMode, waitUntilRunning, ...startOptions } = options;
    const startupPollStartedAt = Date.now();
    const result = await transport.startFromFile({
      ...startOptions,
      contents: contentsBytes,
      fileType: options.fileType ?? "compose",
    });

    const sandbox = new SandboxImpl({
      fileAdapter,
      dataPlaneMode: dataPlaneMode ?? this.dataPlaneMode,
      metadata: result,
      sandboxId: result.sandboxId,
      startupPollStartedAt,
      transport,
    });

    if (waitUntilRunning !== false) {
      try {
        await sandbox.wait(waitRequestOptions(options));
      } catch (error) {
        await this.stopAfterFailedReadiness(sandbox);
        throw error;
      }
    }

    return sandbox;
  }

  public async get(
    sandboxIdOrName: string,
    options: RequestOptions = {},
  ): Promise<GetSandboxResult> {
    validateRequestOptions(options);
    return this.transport.get({
      sandboxId: sandboxIdOrName,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
  }

  public async fromId(
    sandboxIdOrName: string,
    options: FromIdOptions = {},
  ): Promise<PublicSandbox> {
    validateDataPlaneMode(options.dataPlaneMode);
    const { dataPlaneMode, ...requestOptions } = options;
    const result = await this.get(sandboxIdOrName, requestOptions);

    return new SandboxImpl({
      fileAdapter: this.fileAdapter,
      dataPlaneMode: dataPlaneMode ?? this.dataPlaneMode,
      metadata: result,
      // A name can be reused after the sandbox ends, so pin the resolved UUID.
      sandboxId: result.sandboxId,
      transport: this.transport,
    });
  }

  public async list(options: ListSandboxesOptions = {}): Promise<ListSandboxesResult> {
    validateListSandboxesOptions(options);
    return this.transport.list(options);
  }

  public listSandboxes(options: SandboxListOptions = {}): SandboxList {
    validateListSandboxesOptions(options);
    validateDataPlaneMode(options.dataPlaneMode);
    const { dataPlaneMode, ...listOptions } = options;
    return new SandboxList(
      (pageOptions) => this.list(pageOptions),
      (info) => this.toSandbox(info, dataPlaneMode ?? this.dataPlaneMode),
      listOptions,
    );
  }

  public async listAll(options: SandboxListOptions = {}): Promise<readonly PublicSandbox[]> {
    return this.listSandboxes(options).collect();
  }

  private toSandbox(info: SandboxInfo, dataPlaneMode: DataPlaneMode): PublicSandbox {
    return new SandboxImpl({
      fileAdapter: this.fileAdapter,
      dataPlaneMode,
      metadata: info,
      sandboxId: info.sandboxId,
      transport: this.transport,
    });
  }

  public async delete(sandboxId: SandboxId, options: DeleteOptions = {}): Promise<void> {
    validateDeleteOptions(options);
    const { missingOk, ...requestOptions } = options;
    await ignoreMissingSandbox(
      this.transport.delete({
        ...requestOptions,
        sandboxId,
        ...(missingOk === true ? { allowMissing: true } : {}),
      }),
      missingOk === true,
    );
  }

  public async purge(options: PurgeOptions): Promise<PurgeResult> {
    validatePurgeOptions(options);
    return this.transport.purge(options);
  }

  public async deleteSnapshot(
    snapshotId: string,
    options: DeleteSnapshotOptions = {},
  ): Promise<void> {
    validateDeleteSnapshotOptions(options);
    const { missingOk, ...requestOptions } = options;
    await ignoreMissingSandbox(
      this.transport.deleteFileSystemSnapshot({
        ...requestOptions,
        snapshotId,
        ...(missingOk === true ? { allowMissing: true } : {}),
      }),
      missingOk === true,
    );
  }

  public async getSnapshot(
    snapshotId: string,
    options: RequestOptions = {},
  ): Promise<FileSystemSnapshotResult> {
    return getSnapshotRecord(this.transport, snapshotId, options);
  }

  public async listSnapshots(
    options: ListSnapshotsOptions = {},
  ): Promise<readonly FileSystemSnapshotResult[]> {
    return listSnapshotRecords(this.transport, options);
  }

  public async getSnapshotBucketConfig(
    options: RequestOptions = {},
  ): Promise<FileSystemSnapshotBucketConfig> {
    return getSnapshotBucketConfigRecord(this.transport, options);
  }

  public async setSnapshotBucketConfig(
    options: SetSnapshotBucketConfigOptions,
  ): Promise<FileSystemSnapshotBucketConfig> {
    return setSnapshotBucketConfigRecord(this.transport, options);
  }

  public async createNetworkConfig(
    networkConfigId: string,
    options: CreateNetworkConfigOptions = {},
  ): Promise<NetworkConfigResult> {
    return createNetworkConfigRecord(this.transport, networkConfigId, options);
  }

  public async getNetworkConfig(
    networkConfigId: string,
    options: RequestOptions = {},
  ): Promise<NetworkConfigResult> {
    return getNetworkConfigRecord(this.transport, networkConfigId, options);
  }

  public async listNetworkConfigs(
    options: ListNetworkConfigsOptions = {},
  ): Promise<readonly NetworkConfigResult[]> {
    return listNetworkConfigRecords(this.transport, options);
  }

  public async updateNetworkConfig(
    networkConfigId: string,
    network: NetworkOptions,
    options: UpdateNetworkConfigOptions = {},
  ): Promise<NetworkConfigResult> {
    return updateNetworkConfigRecord(this.transport, networkConfigId, network, options);
  }

  public async deleteNetworkConfig(
    networkConfigId: string,
    options: DeleteNetworkConfigOptions = {},
  ): Promise<void> {
    await deleteNetworkConfigRecord(this.transport, networkConfigId, options);
  }

  public async createVolume(volumeId: string, options: CreateVolumeOptions): Promise<VolumeResult> {
    return createVolumeRecord(this.transport, volumeId, options);
  }

  public async getVolume(volumeId: string, options: RequestOptions = {}): Promise<VolumeResult> {
    return getVolumeRecord(this.transport, volumeId, options);
  }

  public async listVolumes(options: ListVolumesOptions = {}): Promise<readonly VolumeResult[]> {
    return listVolumeRecords(this.transport, options);
  }

  public async updateVolume(volumeId: string, options: UpdateVolumeOptions): Promise<VolumeResult> {
    return updateVolumeRecord(this.transport, volumeId, options);
  }

  public async deleteVolume(volumeId: string, options: DeleteVolumeOptions = {}): Promise<void> {
    await deleteVolumeRecord(this.transport, volumeId, options);
  }

  public async validateVolume(
    volumeId: string,
    options: RequestOptions = {},
  ): Promise<VolumeResult> {
    return validateVolumeRecord(this.transport, volumeId, options);
  }

  public async waitUntilVolumeReady(
    volumeId: string,
    options: WaitUntilVolumeReadyOptions = {},
  ): Promise<VolumeResult> {
    return waitUntilVolumeReady(this.transport, volumeId, options);
  }

  public async listRunners(options: ListRunnersOptions = {}): Promise<readonly RunnerInfo[]> {
    return listRunnerRecords(this.transport, options);
  }

  public async getRunner(runnerId: string, options: GetRunnerOptions): Promise<RunnerInfo> {
    return getRunnerRecord(this.transport, runnerId, options);
  }

  public async withSandbox<TResult>(
    callback: WithSandboxCallback<TResult>,
    options?: SandboxRunOptions,
  ): Promise<TResult>;
  public async withSandbox<TResult>(
    command: CommandInput,
    callback: WithSandboxCallback<TResult>,
    options?: SandboxRunOptions,
  ): Promise<TResult>;
  public async withSandbox<TResult>(
    commandOrCallback: CommandInput | WithSandboxCallback<TResult>,
    callbackOrOptions?: SandboxRunOptions | WithSandboxCallback<TResult>,
    options: SandboxRunOptions = {},
  ): Promise<TResult> {
    const sandbox =
      typeof commandOrCallback === "function"
        ? await this.create((callbackOrOptions as SandboxRunOptions | undefined) ?? {})
        : await this.run(commandOrCallback, options);
    const callback =
      typeof commandOrCallback === "function"
        ? commandOrCallback
        : (callbackOrOptions as WithSandboxCallback<TResult>);
    return this.disposeAfterCallback(sandbox, callback);
  }

  /**
   * Starts from an organization template and always stops the sandbox after the
   * callback returns or throws. A callback error is rethrown; a cleanup failure
   * after a successful callback is thrown; a cleanup failure after a callback
   * or readiness error does not replace that error.
   *
   * Accepts the sandbox with `waitUntilRunning: false`, then waits (unless the
   * caller disabled it) before the callback so a readiness failure still
   * `stop`s and the callback is not run.
   *
   * @param templateId Non-empty organization-scoped UUID. Format validation is
   *   performed by the backend.
   */
  public async withSandboxFromTemplate<TResult>(
    templateId: string,
    callback: WithSandboxCallback<TResult>,
    options: SandboxRunFromTemplateOptions = {},
  ): Promise<TResult> {
    validateSandboxRunFromTemplateOptions(templateId, options);
    const sandbox = await this.runFromTemplate(templateId, {
      ...options,
      waitUntilRunning: false,
    });
    return this.disposeAfterCallback(sandbox, async (handle) => {
      if (options.waitUntilRunning !== false) {
        await handle.wait(waitRequestOptions(options));
      }
      return callback(handle);
    });
  }

  /**
   * Starts from a Compose file and always stops the sandbox after the callback
   * returns or throws. Accepts the sandbox with `waitUntilRunning: false`, then
   * waits (unless the caller disabled it) before the callback so a readiness
   * failure still `stop`s and the callback is not run.
   */
  public async withSandboxFromFile<TResult>(
    contents: SandboxFileContents,
    callback: WithSandboxCallback<TResult>,
    options: SandboxRunFromFileOptions,
  ): Promise<TResult> {
    validateSandboxRunFromFileOptions(contents, options);
    const sandbox = await this.runFromFile(contents, {
      ...options,
      waitUntilRunning: false,
    });
    return this.disposeAfterCallback(sandbox, async (handle) => {
      if (options.waitUntilRunning !== false) {
        await handle.wait(waitRequestOptions(options));
      }
      return callback(handle);
    });
  }

  private async disposeAfterCallback<TResult>(
    sandbox: PublicSandbox,
    callback: WithSandboxCallback<TResult>,
  ): Promise<TResult> {
    let callbackResult:
      | { readonly ok: true; readonly value: TResult }
      | { readonly error: unknown; readonly ok: false };

    try {
      callbackResult = {
        ok: true,
        value: await callback(sandbox),
      };
    } catch (error) {
      callbackResult = { error, ok: false };
    }

    try {
      await sandbox.stop();
    } catch (error) {
      if (callbackResult.ok) {
        throw error;
      }
    }

    if (!callbackResult.ok) {
      throw callbackResult.error;
    }

    return callbackResult.value;
  }

  private async stopAfterFailedReadiness(sandbox: PublicSandbox): Promise<void> {
    try {
      await sandbox.stop({
        missingOk: true,
        timeoutMs: READINESS_CLEANUP_TIMEOUT_MS,
      });
    } catch {
      // Keep the original readiness error; do not wrap or replace it.
    }
  }
}

function waitRequestOptions(options: RequestOptions): {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
} {
  return {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  };
}
