// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { CWSandboxTimeoutError } from "../../errors.js";
import type { SandboxAuth } from "../../public/auth.js";
import type {
  CommandProcess,
  CommandProcessWithStdin,
  ProcessResult,
  TerminalSession,
} from "../../public/commands.js";
import type { RequestOptions } from "../../public/common.js";
import type { RunnerInfo } from "../../public/discovery.js";
import type { LogEntryStream, LogRawStream, LogStream } from "../../public/logs.js";
import type { NetworkConfigResult } from "../../public/network-config.js";
import type {
  FileSystemSnapshotResult,
  ListSandboxesOptions,
  ListSandboxesResult,
  PurgeOptions,
  PurgeResult,
  StartSandboxResult,
} from "../../public/sandbox.js";
import type { FileSystemSnapshotBucketConfig } from "../../public/snapshot-bucket.js";
import type { VolumeResult } from "../../public/volume.js";
import type { SandboxTransport } from "../../transport.js";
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
  StartCommandRequest,
  StartShellRequest,
  StartSandboxRequest,
  StopSandboxAlreadyGone,
  StopSandboxRequest,
  StopSandboxSnapshots,
  StreamLogsRequest,
  UpdateNetworkConfigRequest,
  CreateVolumeRequest,
  DeleteVolumeRequest,
  GetVolumeRequest,
  ListVolumesRequest,
  ListVolumesResult,
  UpdateSnapshotBucketConfigRequest,
  UpdateVolumeRequest,
  ValidateVolumeRequest,
} from "../../transport/types.js";
import { createGrpcClients, type GrpcClients } from "./channel.js";
import { startGrpcCommand } from "./command-stream.js";
import { DirectDataPlane, type DirectDataPlaneLease } from "./direct-data-plane.js";
import { isGrpcUnavailable, isRunnerShardRetiringError } from "./errors.js";
import {
  GetAvailableRunnerRequest,
  RunnerView,
} from "./generated/coreweave/sandbox/v1/discovery.js";
import {
  DeleteNetworkConfigRequest as ProtoDeleteNetworkConfigRequest,
  GetNetworkConfigRequest as ProtoGetNetworkConfigRequest,
  ListNetworkConfigsRequest as ProtoListNetworkConfigsRequest,
} from "./generated/coreweave/sandbox/v1/network_config.js";
import {
  CreateFileSystemSnapshotRequest as ProtoCreateFileSystemSnapshotRequest,
  DeleteFileSystemSnapshotRequest as ProtoDeleteFileSystemSnapshotRequest,
  GetFileSystemSnapshotRequest as ProtoGetFileSystemSnapshotRequest,
  GetSandboxBuildLogsRequest as ProtoGetSandboxBuildLogsRequest,
  ListFileSystemSnapshotsRequest as ProtoListFileSystemSnapshotsRequest,
  PurgeSandboxesRequest as ProtoPurgeSandboxesRequest,
  SandboxDataPermission,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import {
  GetFileSystemSnapshotBucketConfigRequest,
  UpdateFileSystemSnapshotBucketConfigRequest,
} from "./generated/coreweave/sandbox/v1/settings.js";
import {
  DeleteVolumeRequest as ProtoDeleteVolumeRequest,
  GetVolumeRequest as ProtoGetVolumeRequest,
  ValidateVolumeRequest as ProtoValidateVolumeRequest,
} from "./generated/coreweave/sandbox/v1/volume.js";
import { startGrpcLogStream } from "./log-stream.js";
import {
  toProtoCreateFromFileRequest,
  toProtoCreateFromTemplateRequest,
  toProtoCreateNetworkConfigRequest,
  toProtoCreateRequest,
  toProtoDeleteRequest,
  toProtoResourceScope,
  toProtoExecRequest,
  toProtoListAvailableRunnersRequest,
  toProtoListSandboxesRequest,
  toProtoUpdateNetworkConfigRequest,
  toProtoCreateVolumeRequest,
  toProtoListVolumesRequest,
  toProtoUpdateVolumeRequest,
  toScratchVolumeNames,
  toSdkBuildLogs,
  toSdkFileSystemSnapshot,
  toSdkGetSandboxResult,
  toSdkListSandboxesResult,
  toSdkNetworkConfig,
  toSdkProcessResult,
  toSdkRunner,
  toSdkSnapshotBucketConfig,
  toSdkVolume,
  toSdkStartSandboxResult,
} from "./mappers.js";
import { createWithPlacementSpillover } from "./placement-spillover.js";
import { retryCreateCapacity } from "./retry-create-capacity.js";
import { isRawSandboxNotFound, retryHintedUnavailable } from "./retry-hinted-unavailable.js";
import { toRpcOptions, withGrpcErrorMapping } from "./rpc.js";
import { startGrpcShell } from "./terminal-stream.js";

export interface GrpcSandboxTransportOptions {
  readonly apiKey?: string;
  readonly auth?: SandboxAuth;
  readonly baseUrl: string;
}

export class GrpcSandboxTransport implements SandboxTransport {
  /** Exposed so the factory can create a FileAdapter from the same channel. */
  public readonly clients: GrpcClients;
  public readonly directDataPlane: DirectDataPlane;
  private readonly client: GrpcClients["client"];
  private readonly discoveryClient: GrpcClients["discoveryClient"];
  private readonly networkConfigClient: GrpcClients["networkConfigClient"];
  private readonly settingsClient: GrpcClients["settingsClient"];
  private readonly volumeClient: GrpcClients["volumeClient"];

  public constructor(options: GrpcSandboxTransportOptions) {
    this.clients = createGrpcClients(options);
    this.client = this.clients.client;
    this.discoveryClient = this.clients.discoveryClient;
    this.networkConfigClient = this.clients.networkConfigClient;
    this.settingsClient = this.clients.settingsClient;
    this.volumeClient = this.clients.volumeClient;
    this.directDataPlane = new DirectDataPlane(this.client);
  }

  public async start(request: StartSandboxRequest): Promise<StartSandboxResult> {
    const response = await withGrpcErrorMapping(
      "Start sandbox",
      () =>
        createWithPlacementSpillover(request, (attempt) => {
          // Build once per placement attempt so its capacity retries reuse the
          // same body and request ID, and a spill gets a new request ID.
          const body = toProtoCreateRequest(attempt);
          return retryCreateCapacity(
            (timeoutMs) =>
              this.client.createSandbox(
                body,
                toRpcOptions({
                  ...(attempt.signal === undefined ? {} : { signal: attempt.signal }),
                  ...(timeoutMs === undefined ? {} : { timeoutMs }),
                }),
              ).response,
            attempt,
          );
        }),
      restoreErrorContext(request),
    );

    return toSdkStartSandboxResult(response);
  }

  public async startFromTemplate(
    request: StartSandboxFromTemplateRequest,
  ): Promise<StartSandboxResult> {
    // Build once so all capacity retries reuse the same body and request ID.
    const body = toProtoCreateFromTemplateRequest(request);
    const response = await withGrpcErrorMapping(
      "Create sandbox from template",
      () =>
        retryCreateCapacity(
          (timeoutMs) =>
            this.client.createSandboxFromTemplate(
              body,
              toRpcOptions({
                ...(request.signal === undefined ? {} : { signal: request.signal }),
                ...(timeoutMs === undefined ? {} : { timeoutMs }),
              }),
            ).response,
          request,
        ),
      restoreErrorContext(request),
    );

    return toSdkStartSandboxResult(response);
  }

  public async startFromFile(request: StartSandboxFromFileRequest): Promise<StartSandboxResult> {
    // Build once so all capacity retries reuse the same body and request ID.
    const body = toProtoCreateFromFileRequest(request);
    const response = await withGrpcErrorMapping("Create sandbox from file", () =>
      retryCreateCapacity(
        (timeoutMs) =>
          this.client.createSandboxFromFile(
            body,
            toRpcOptions({
              ...(request.signal === undefined ? {} : { signal: request.signal }),
              ...(timeoutMs === undefined ? {} : { timeoutMs }),
            }),
          ).response,
        request,
      ),
    );

    return toSdkStartSandboxResult(response);
  }

  public async get(request: GetSandboxRequest): Promise<GetSandboxRecord> {
    const call = async (timeoutMs: number | undefined) =>
      this.client.getSandbox(
        {
          sandboxId: request.sandboxId,
        },
        toRpcOptions({
          ...(request.signal === undefined ? {} : { signal: request.signal }),
          ...(timeoutMs === undefined ? {} : { timeoutMs }),
        }),
      ).response;
    const response = await withGrpcErrorMapping(
      "Get sandbox",
      () =>
        request.retryHintedUnavailable === true
          ? retryHintedUnavailable(call, {
              operation: "Get sandbox",
              ...(request.signal === undefined ? {} : { signal: request.signal }),
              ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
            })
          : call(request.timeoutMs),
      request.sandboxId,
    );

    const result = toSdkGetSandboxResult(response);
    const scratchVolumeNames =
      request.includeScratchVolumeNames === true ? toScratchVolumeNames(response) : undefined;
    return scratchVolumeNames === undefined ? result : { ...result, scratchVolumeNames };
  }

  public async getBuildLogs(request: GetBuildLogsRequest): Promise<GetBuildLogsResult> {
    const response = await withGrpcErrorMapping(
      "Get build logs",
      () =>
        this.client.getSandboxBuildLogs(
          ProtoGetSandboxBuildLogsRequest.create({
            sandboxId: request.sandboxId,
            service: request.service,
          }),
          toRpcOptions(request),
        ).response,
      request.sandboxId,
    );

    return toSdkBuildLogs(response);
  }

  public async list(options: ListSandboxesOptions): Promise<ListSandboxesResult> {
    const response = await withGrpcErrorMapping(
      "List sandboxes",
      () =>
        this.client.listSandboxes(toProtoListSandboxesRequest(options), toRpcOptions(options))
          .response,
    );

    return toSdkListSandboxesResult(response);
  }

  public async delete(request: DeleteSandboxRequest): Promise<void> {
    await withGrpcErrorMapping(
      "Delete sandbox",
      () => this.deleteWithRetry(request, "Delete sandbox"),
      request.sandboxId,
    );
    this.directDataPlane.discardSandbox(request.sandboxId);
  }

  /** Never retried: the caller decides whether to purge again. */
  public async purge(options: PurgeOptions): Promise<PurgeResult> {
    const response = await withGrpcErrorMapping(
      "Purge sandboxes",
      () =>
        this.client.purgeSandboxes(
          // requestId is reserved: the server rejects any non-empty value.
          ProtoPurgeSandboxesRequest.create({
            dryRun: options.dryRun === true,
            purgeAll: options.purgeAll === true,
            tags: [...(options.tags ?? [])],
          }),
          toRpcOptions(options),
        ).response,
    );

    return {
      failedSandboxIds: [...response.failedSandboxIds],
      purgeCount: response.purgeCount,
      retryableFailedSandboxIds: [...response.retryableFailedSandboxIds],
    };
  }

  public async createFileSystemSnapshot(
    request: CreateFileSystemSnapshotRequest,
  ): Promise<FileSystemSnapshotResult> {
    const response = await withGrpcErrorMapping(
      "Create file-system snapshot",
      () =>
        this.client.createFileSystemSnapshot(
          ProtoCreateFileSystemSnapshotRequest.create({
            scope: toProtoResourceScope(request.scope),
            requestId: request.requestId,
            sandboxId: request.sandboxId,
            ...(request.scratchVolumeName === undefined || request.scratchVolumeName === ""
              ? {}
              : { scratchVolumeName: request.scratchVolumeName }),
          }),
          toRpcOptions(request),
        ).response,
      request.sandboxId,
    );

    return toSdkFileSystemSnapshot(response);
  }

  public async getFileSystemSnapshot(
    request: GetFileSystemSnapshotRequest,
  ): Promise<FileSystemSnapshotResult> {
    const response = await withGrpcErrorMapping(
      "Get file-system snapshot",
      () =>
        this.client.getFileSystemSnapshot(
          ProtoGetFileSystemSnapshotRequest.create({
            fileSystemSnapshotId: request.snapshotId,
          }),
          toRpcOptions(request),
        ).response,
      { fileSystemSnapshotId: request.snapshotId },
    );

    return toSdkFileSystemSnapshot(response);
  }

  public async listFileSystemSnapshots(
    request: ListFileSystemSnapshotsRequest,
  ): Promise<ListFileSystemSnapshotsResult> {
    const response = await withGrpcErrorMapping(
      "List file-system snapshots",
      () =>
        this.client.listFileSystemSnapshots(
          ProtoListFileSystemSnapshotsRequest.create({
            scope: toProtoResourceScope(request.scope),
            ...(request.pageToken === undefined ? {} : { pageToken: request.pageToken }),
            ...(request.sourceSandboxId === undefined
              ? {}
              : { sourceSandboxId: request.sourceSandboxId }),
          }),
          toRpcOptions(request),
        ).response,
    );

    return {
      snapshots: response.fileSystemSnapshots.map(toSdkFileSystemSnapshot),
      ...(response.nextPageToken === "" ? {} : { nextPageToken: response.nextPageToken }),
    };
  }

  public async deleteFileSystemSnapshot(request: DeleteFileSystemSnapshotRequest): Promise<void> {
    await withGrpcErrorMapping(
      "Delete file-system snapshot",
      () =>
        this.client.deleteFileSystemSnapshot(
          ProtoDeleteFileSystemSnapshotRequest.create({
            allowMissing: request.allowMissing === true,
            fileSystemSnapshotId: request.snapshotId,
          }),
          toRpcOptions(request),
        ).response,
      { fileSystemSnapshotId: request.snapshotId },
    );
  }

  public async getSnapshotBucketConfig(
    request: RequestOptions,
  ): Promise<FileSystemSnapshotBucketConfig> {
    const response = await withGrpcErrorMapping(
      "Get file-system snapshot bucket config",
      () =>
        this.settingsClient.getFileSystemSnapshotBucketConfig(
          GetFileSystemSnapshotBucketConfigRequest.create(),
          toRpcOptions(request),
        ).response,
    );

    return toSdkSnapshotBucketConfig(response);
  }

  /** No update mask: the server replaces the whole config. */
  public async updateSnapshotBucketConfig(
    request: UpdateSnapshotBucketConfigRequest,
  ): Promise<FileSystemSnapshotBucketConfig> {
    const response = await withGrpcErrorMapping(
      "Set file-system snapshot bucket config",
      () =>
        this.settingsClient.updateFileSystemSnapshotBucketConfig(
          UpdateFileSystemSnapshotBucketConfigRequest.create({
            fileSystemSnapshotBucketConfig: {
              bucketName: request.bucketName,
              region: request.region,
            },
          }),
          toRpcOptions(request),
        ).response,
    );

    return toSdkSnapshotBucketConfig(response);
  }

  public async createNetworkConfig(
    request: CreateNetworkConfigRequest,
  ): Promise<NetworkConfigResult> {
    const response = await withGrpcErrorMapping(
      "Create network config",
      () =>
        this.networkConfigClient.createNetworkConfig(
          toProtoCreateNetworkConfigRequest(request),
          toRpcOptions(request),
        ).response,
    );

    return toSdkNetworkConfig(response);
  }

  public async getNetworkConfig(request: GetNetworkConfigRequest): Promise<NetworkConfigResult> {
    const response = await withGrpcErrorMapping(
      "Get network config",
      () =>
        this.networkConfigClient.getNetworkConfig(
          ProtoGetNetworkConfigRequest.create({ networkConfigId: request.networkConfigId }),
          toRpcOptions(request),
        ).response,
    );

    return toSdkNetworkConfig(response);
  }

  public async listNetworkConfigs(
    request: ListNetworkConfigsRequest,
  ): Promise<ListNetworkConfigsResult> {
    const response = await withGrpcErrorMapping(
      "List network configs",
      () =>
        this.networkConfigClient.listNetworkConfigs(
          ProtoListNetworkConfigsRequest.create({
            ...(request.pageToken === undefined ? {} : { pageToken: request.pageToken }),
            ...(request.platformManaged === undefined
              ? {}
              : { platformManaged: request.platformManaged }),
          }),
          toRpcOptions(request),
        ).response,
    );

    return {
      networkConfigs: response.networkConfigs.map(toSdkNetworkConfig),
      ...(response.nextPageToken === undefined || response.nextPageToken === ""
        ? {}
        : { nextPageToken: response.nextPageToken }),
    };
  }

  public async updateNetworkConfig(
    request: UpdateNetworkConfigRequest,
  ): Promise<NetworkConfigResult> {
    const response = await withGrpcErrorMapping(
      "Update network config",
      () =>
        this.networkConfigClient.updateNetworkConfig(
          toProtoUpdateNetworkConfigRequest(request),
          toRpcOptions(request),
        ).response,
    );

    return toSdkNetworkConfig(response);
  }

  public async deleteNetworkConfig(request: DeleteNetworkConfigRequest): Promise<void> {
    await withGrpcErrorMapping(
      "Delete network config",
      () =>
        this.networkConfigClient.deleteNetworkConfig(
          ProtoDeleteNetworkConfigRequest.create({
            allowMissing: request.allowMissing === true,
            networkConfigId: request.networkConfigId,
          }),
          toRpcOptions(request),
        ).response,
    );
  }

  public async createVolume(request: CreateVolumeRequest): Promise<VolumeResult> {
    const response = await withGrpcErrorMapping(
      "Create volume",
      () =>
        this.volumeClient.createVolume(toProtoCreateVolumeRequest(request), toRpcOptions(request))
          .response,
    );

    return toSdkVolume(response);
  }

  public async getVolume(request: GetVolumeRequest): Promise<VolumeResult> {
    const response = await withGrpcErrorMapping(
      "Get volume",
      () =>
        this.volumeClient.getVolume(
          ProtoGetVolumeRequest.create({ volumeId: request.volumeId }),
          toRpcOptions(request),
        ).response,
    );

    return toSdkVolume(response);
  }

  public async listVolumes(request: ListVolumesRequest): Promise<ListVolumesResult> {
    const response = await withGrpcErrorMapping(
      "List volumes",
      () =>
        this.volumeClient.listVolumes(toProtoListVolumesRequest(request), toRpcOptions(request))
          .response,
    );

    return {
      volumes: response.volumes.map(toSdkVolume),
      ...(response.nextPageToken === undefined || response.nextPageToken === ""
        ? {}
        : { nextPageToken: response.nextPageToken }),
    };
  }

  public async updateVolume(request: UpdateVolumeRequest): Promise<VolumeResult> {
    const response = await withGrpcErrorMapping(
      "Update volume",
      () =>
        this.volumeClient.updateVolume(toProtoUpdateVolumeRequest(request), toRpcOptions(request))
          .response,
    );

    return toSdkVolume(response);
  }

  public async deleteVolume(request: DeleteVolumeRequest): Promise<void> {
    await withGrpcErrorMapping(
      "Delete volume",
      () =>
        this.volumeClient.deleteVolume(
          ProtoDeleteVolumeRequest.create({
            allowMissing: request.allowMissing === true,
            force: request.force === true,
            volumeId: request.volumeId,
          }),
          toRpcOptions(request),
        ).response,
    );
  }

  public async validateVolume(request: ValidateVolumeRequest): Promise<VolumeResult> {
    const response = await withGrpcErrorMapping(
      "Validate volume",
      () =>
        this.volumeClient.validateVolume(
          ProtoValidateVolumeRequest.create({ volumeId: request.volumeId }),
          toRpcOptions(request),
        ).response,
    );

    return toSdkVolume(response);
  }

  public async listRunners(request: ListRunnersRequest): Promise<ListRunnersResult> {
    const response = await withGrpcErrorMapping(
      "List runners",
      () =>
        this.discoveryClient.listAvailableRunners(
          toProtoListAvailableRunnersRequest(request),
          toRpcOptions(request),
        ).response,
    );

    return {
      runners: response.runners.map(toSdkRunner),
      ...(response.nextPageToken === "" ? {} : { nextPageToken: response.nextPageToken }),
    };
  }

  public async getRunner(request: GetRunnerRequest): Promise<RunnerInfo> {
    const response = await withGrpcErrorMapping(
      "Get runner",
      () =>
        this.discoveryClient.getAvailableRunner(
          GetAvailableRunnerRequest.create({
            organizationId: request.organizationId,
            runnerId: request.runnerId,
            view: RunnerView.FULL,
          }),
          toRpcOptions(request),
        ).response,
    );

    return toSdkRunner(response);
  }

  public async exec(request: ExecRequest): Promise<ProcessResult> {
    // The first lease wait is outside the command budget. A retry on a new
    // runner gets only what is left of it, including its own lease wait.
    let deadline: number | undefined;
    const withRemainingTimeout = (): ExecRequest =>
      deadline === undefined
        ? request
        : { ...request, timeoutMs: Math.max(0, deadline - Date.now()) };
    const timedOut = (cause: unknown, message = "Exec command timed out."): CWSandboxTimeoutError =>
      new CWSandboxTimeoutError(message, {
        cause,
        operation: "Exec command",
        sandboxId: request.sandboxId,
        transport: "grpc",
      });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let lease: DirectDataPlaneLease | undefined;
      try {
        lease = await this.acquireDirectLease(withRemainingTimeout(), SandboxDataPermission.EXEC);
      } catch (error) {
        if (deadline !== undefined && deadline <= Date.now()) {
          throw timedOut(error, "Exec command timed out while reconnecting.");
        }
        throw error;
      }
      if (request.timeoutMs !== undefined) {
        deadline ??= Date.now() + request.timeoutMs;
      }
      let discard = false;
      try {
        const rpcOptions = toRpcOptions(withRemainingTimeout());
        const response = await withGrpcErrorMapping(
          "Exec command",
          () =>
            (lease?.client ?? this.client).exec(toProtoExecRequest(request), rpcOptions).response,
          request.sandboxId,
        );
        return toSdkProcessResult(request.command, response);
      } catch (error) {
        if (lease !== undefined && isGrpcUnavailable(error)) {
          discard = true;
          await lease.discard();
        }
        if (lease !== undefined && attempt === 0 && isRunnerShardRetiringError(error)) {
          if (deadline !== undefined && deadline <= Date.now()) {
            throw timedOut(error);
          }
          continue;
        }
        throw error;
      } finally {
        await lease?.release({ discard });
      }
    }
    throw new Error("unreachable");
  }

  public async startCommand(
    request: StartCommandRequest & { readonly stdin?: false },
  ): Promise<CommandProcess>;
  public async startCommand(
    request: StartCommandRequest & { readonly stdin: true },
  ): Promise<CommandProcessWithStdin>;
  public async startCommand(
    request: StartCommandRequest,
  ): Promise<CommandProcess | CommandProcessWithStdin> {
    const lease = await this.directDataPlane.acquire({
      dataPlaneMode: request.dataPlaneMode ?? "auto",
      permission: SandboxDataPermission.STREAM_EXEC,
      sandboxId: request.sandboxId,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    });
    try {
      return await startGrpcCommand(
        lease?.client ?? this.client,
        request,
        lease === undefined ? undefined : (error) => settleDirectLease(lease, error),
      );
    } catch (error) {
      await settleDirectLease(lease, error);
      throw error;
    }
  }

  public async startShell(request: StartShellRequest): Promise<TerminalSession> {
    const lease = await this.directDataPlane.acquire({
      dataPlaneMode: request.dataPlaneMode ?? "auto",
      permission: SandboxDataPermission.STREAM_EXEC,
      sandboxId: request.sandboxId,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    });
    try {
      return await startGrpcShell(
        lease?.client ?? this.client,
        request,
        lease === undefined ? undefined : (error) => settleDirectLease(lease, error),
      );
    } catch (error) {
      await settleDirectLease(lease, error);
      throw error;
    }
  }

  public async streamLogs(
    request: StreamLogsRequest,
  ): Promise<LogEntryStream | LogRawStream | LogStream> {
    const lease = await this.directDataPlane.acquire({
      dataPlaneMode: request.dataPlaneMode ?? "auto",
      permission: SandboxDataPermission.STREAM_LOGS,
      sandboxId: request.sandboxId,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    });
    try {
      return await startGrpcLogStream(
        lease?.client ?? this.client,
        request,
        lease === undefined ? undefined : (error) => settleDirectLease(lease, error),
      );
    } catch (error) {
      await settleDirectLease(lease, error);
      throw error;
    }
  }

  public async stop(
    request: StopSandboxRequest,
  ): Promise<void | StopSandboxAlreadyGone | StopSandboxSnapshots> {
    if (request.snapshotVolumes !== undefined && request.snapshotVolumes.length > 0) {
      return this.stopWithSnapshot(request);
    }
    const alreadyGone = await withGrpcErrorMapping(
      "Stop sandbox",
      () => this.deleteWithRetry(request, "Stop sandbox"),
      request.sandboxId,
    );
    this.directDataPlane.discardSandbox(request.sandboxId);
    return alreadyGone ? { alreadyGone: true } : undefined;
  }

  /**
   * Sent once and never retried: a replay could take a second snapshot. A
   * caller that retries the stop reuses `requestId` to get the same snapshot.
   */
  private async stopWithSnapshot(request: StopSandboxRequest): Promise<StopSandboxSnapshots> {
    const response = await withGrpcErrorMapping(
      "Stop sandbox",
      () =>
        this.client.deleteSandbox(toProtoDeleteRequest(request), toRpcOptions(request)).response,
      request.sandboxId,
    );
    this.directDataPlane.discardSandbox(request.sandboxId);
    return { fileSystemSnapshotIds: [...response.fileSystemSnapshotIds] };
  }

  /**
   * Return true for absence detected on a retry, false for ordinary success.
   * Preserve the caller's allowMissing behavior on the first call.
   */
  private async deleteWithRetry(
    request: DeleteSandboxRequest | StopSandboxRequest,
    operation: string,
  ): Promise<boolean> {
    let attempts = 0;
    try {
      await retryHintedUnavailable(
        async (timeoutMs) => {
          attempts += 1;
          // Preserve NOT_FOUND on retries: allowMissing would hide absence as an
          // empty success and make stop() poll a missing sandbox. Snapshot stops
          // never come here, so a retry cannot change a snapshot request.
          await this.client.deleteSandbox(
            toProtoDeleteRequest(attempts > 1 ? { ...request, allowMissing: false } : request),
            toRpcOptions({
              ...(request.signal === undefined ? {} : { signal: request.signal }),
              ...(timeoutMs === undefined ? {} : { timeoutMs }),
            }),
          ).response;
        },
        {
          operation,
          ...(request.signal === undefined ? {} : { signal: request.signal }),
          ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
        },
      );
      return false;
    } catch (error) {
      if (attempts > 1 && isRawSandboxNotFound(error)) {
        return true;
      }
      throw error;
    }
  }

  private acquireDirectLease(
    request: ExecRequest,
    permission: SandboxDataPermission,
  ): Promise<DirectDataPlaneLease | undefined> {
    return this.directDataPlane.acquire({
      dataPlaneMode: request.dataPlaneMode ?? "auto",
      permission,
      sandboxId: request.sandboxId,
      ...(request.signal === undefined ? {} : { signal: request.signal }),
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    });
  }
}

async function settleDirectLease(
  lease: DirectDataPlaneLease | undefined,
  error?: unknown,
): Promise<void> {
  if (lease === undefined) {
    return;
  }
  const discard = error !== undefined && isGrpcUnavailable(error);
  if (discard) {
    await lease.discard();
  }
  await lease.release({ discard });
}

/** Attach the convenience restore snapshot ID to create errors. */
function restoreErrorContext(request: StartSandboxRequest | StartSandboxFromTemplateRequest): {
  readonly fileSystemSnapshotId?: string;
} {
  const snapshotId = request.fileSystemSnapshot?.restoreFromSnapshotId;
  return snapshotId === undefined || snapshotId === "" ? {} : { fileSystemSnapshotId: snapshotId };
}
