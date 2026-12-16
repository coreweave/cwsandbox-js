// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { DEFAULT_GRACEFUL_SHUTDOWN_SECONDS, DEFAULT_SNAPSHOT_TIMEOUT_MS } from "./defaults.js";
import {
  CWSandboxSnapshotError,
  CWSandboxSnapshotOnStopConflictError,
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxValidationError,
} from "./errors.js";
import { ignoreMissingSandbox } from "./internal/delete.js";
import {
  CWSANDBOX_ERROR_DOMAIN,
  CWSANDBOX_INVALID_REQUEST,
  isSandboxNotFound,
} from "./internal/error-info.js";
import {
  validateDeleteOptions,
  validateRequestOptions,
  validateStopOptions,
} from "./internal/validation/index.js";
import type {
  CommandInput,
  ExecOptions,
  ProcessResult,
  SandboxCommands,
  ShellOptions,
  TerminalSession,
} from "./public/commands.js";
import type { RequestOptions } from "./public/common.js";
import type { Container } from "./public/containers.js";
import type { DataPlaneMode } from "./public/data-plane.js";
import type { SandboxFiles } from "./public/files.js";
import type { SandboxLogs } from "./public/logs.js";
import type { NetworkConfigResult, UpdateNetworkConfigOptions } from "./public/network-config.js";
import type {
  CidrBlock,
  DnsEgressMode,
  EffectiveEgressRule,
  EffectiveIngressRule,
  HttpsEndpointStatus,
  NetworkOptions,
  PortRange,
  ServiceUrl,
  TlsPassthroughEndpointStatus,
} from "./public/network.js";
import type {
  BuildLogs,
  DeleteOptions,
  FileSystemSnapshotResult,
  GetSandboxResult,
  ResourceScope,
  Sandbox as PublicSandbox,
  SandboxContainerStatus,
  SandboxControl,
  SandboxExecStats,
  SandboxId,
  SandboxMetadata,
  SandboxResourceSpec,
  SandboxStatus,
  SandboxExposedPort,
  StartSandboxResult,
  StopOptions,
  SnapshotOptions,
  WaitOptions,
} from "./public/sandbox.js";
import { SandboxBuildLogs } from "./runtime/build-logs.js";
import { createSandboxCommands, execCommand } from "./runtime/commands.js";
import type { ExecStatsCounter, SandboxRuntime } from "./runtime/context.js";
import { FileTransfer } from "./runtime/file-transfer.js";
import { createSandboxFiles } from "./runtime/files.js";
import { createSandboxLogs } from "./runtime/logs.js";
import { updateNetworkConfigRecord } from "./runtime/network-config.js";
import { startShell } from "./runtime/shell.js";
import {
  captureFileSystemSnapshot,
  type CaptureFileSystemSnapshotOptions,
  waitForExistingSnapshot,
} from "./runtime/snapshot.js";
import { STARTING_STATUSES, waitForSandbox, type WaitForSandboxOptions } from "./runtime/wait.js";
import type { SandboxTransport } from "./transport.js";
import type { FileAdapter } from "./transport/file-adapter.js";

const TERMINAL_STATUSES = new Set<SandboxStatus>(["completed", "failed", "terminated"]);
const ADDRESS_RETAIN_STATUSES = new Set<SandboxStatus>(["creating", "running"]);
const STOP_OPERATION = "Stop sandbox";
/**
 * Added to the archive budget and grace period for a snapshot stop's RPC
 * deadline, to cover the server's own slack and the round trip (Python
 * `DEFAULT_FSS_STOP_CLIENT_SLACK_SECONDS`).
 */
const SNAPSHOT_STOP_CLIENT_SLACK_MS = 35_000;

/** Set once the server has accepted the shared stop (or the sandbox was already stopping). */
interface StopAttempt {
  accepted: boolean;
}

interface SandboxOptions {
  readonly dataPlaneMode?: DataPlaneMode;
  readonly fileAdapter: FileAdapter;
  readonly metadata?: SandboxMetadata | StartSandboxResult;
  readonly sandboxId: SandboxId;
  readonly scratchVolumeNames?: readonly string[];
  /** `Date.now()` just before this client's create request. Omitted for adopted sandboxes. */
  readonly startupPollStartedAt?: number;
  readonly transport: SandboxTransport;
}

/** Private implementation; construct via client factories only. */
export class Sandbox implements PublicSandbox {
  public readonly commands: SandboxCommands;
  public readonly files: SandboxFiles;
  public readonly logs: SandboxLogs;

  public readonly sandboxId: SandboxId;

  private metadata: SandboxMetadata;
  private readonly execCounters: ExecStatsCounter = {
    execCount: 0,
    execCompletedOk: 0,
    execCompletedNonzero: 0,
    execFailures: 0,
  };
  private readonly retainedEndpointShareToken: string | undefined;
  private readonly runtime: SandboxRuntime;
  private statusUpdatedAtMs: number | undefined;
  /** Only snapshot callers requesting the same visibility can join a shared stop. */
  private sharedStop:
    | { readonly promise: Promise<void>; readonly scope: ResourceScope | undefined }
    | undefined;
  private snapshotOnStopId: string | undefined;
  // Cleared once startup is over or a stop begins, so later waits keep the
  // normal backoff (Python parity). A wait already in flight keeps its own
  // copy and may keep capping after stop() starts, until the sandbox leaves
  // pending/creating or the 15s window ends. Python checks this on every poll;
  // the difference is a few extra Gets at most.
  private startupPollStartedAt: number | undefined;

  public constructor(options: SandboxOptions) {
    const dataPlaneMode = options.dataPlaneMode;
    this.sandboxId = options.sandboxId;
    this.startupPollStartedAt = options.startupPollStartedAt;
    this.retainedEndpointShareToken = createTimeEndpointShareToken(options.metadata);
    this.metadata = {
      ...cloneMetadata(options.metadata),
      sandboxId: this.sandboxId,
      ...cloneServiceDerivedFields(options.metadata),
    };
    this.statusUpdatedAtMs = options.metadata === undefined ? undefined : Date.now();
    const fileTransfer = new FileTransfer(this.sandboxId, options.fileAdapter, dataPlaneMode);
    this.runtime = {
      sandboxId: this.sandboxId,
      transport: options.transport,
      execStats: this.execCounters,
      ...(dataPlaneMode === undefined ? {} : { dataPlaneMode }),
      ...(options.scratchVolumeNames === undefined
        ? {}
        : { scratchVolumeNames: options.scratchVolumeNames }),
    };
    this.commands = createSandboxCommands(this.runtime);
    this.files = createSandboxFiles(fileTransfer);
    this.logs = createSandboxLogs(this.runtime);
  }

  public get tags(): readonly string[] {
    return [...(this.metadata.tags ?? [])];
  }

  public get createdAt(): Date | undefined {
    return this.metadata.createdAt === undefined ? undefined : new Date(this.metadata.createdAt);
  }

  public get control(): SandboxControl | undefined {
    return this.metadata.control;
  }

  public get attachedVolumeIds(): readonly string[] | undefined {
    return this.metadata.attachedVolumeIds === undefined
      ? undefined
      : [...this.metadata.attachedVolumeIds];
  }

  public get containerStatuses(): readonly SandboxContainerStatus[] | undefined {
    return this.metadata.containerStatuses?.map((row) => ({ ...row }));
  }

  public get effectiveEgress(): readonly EffectiveEgressRule[] | undefined {
    return cloneEgressRules(this.metadata.effectiveEgress);
  }

  public get effectiveIngress(): readonly EffectiveIngressRule[] | undefined {
    return cloneIngressRules(this.metadata.effectiveIngress);
  }

  public get effectiveRuntimeClass(): string | undefined {
    return this.metadata.effectiveRuntimeClass;
  }

  public get execStats(): SandboxExecStats {
    return { ...this.execCounters };
  }

  public get containers(): readonly Container[] | undefined {
    return this.metadata.containers === undefined
      ? undefined
      : cloneContainers(this.metadata.containers);
  }

  public get displayName(): string | undefined {
    return this.metadata.displayName;
  }

  public get fileSystemSnapshotId(): string | undefined {
    return this.snapshotOnStopId;
  }

  public get exitCode(): number | undefined {
    return this.metadata.exitCode;
  }

  public get dnsEgressNames(): readonly string[] | undefined {
    return this.metadata.dnsEgressNames === undefined
      ? undefined
      : [...this.metadata.dnsEgressNames];
  }

  public get effectiveDnsEgress(): DnsEgressMode | undefined {
    return this.metadata.effectiveDnsEgress;
  }

  public get endpointShareToken(): string | undefined {
    return this.retainedEndpointShareToken;
  }

  public get exposedPorts(): readonly SandboxExposedPort[] | undefined {
    return this.metadata.exposedPorts?.map((port) => ({ ...port }));
  }

  public get headlessServices(): boolean | undefined {
    return this.metadata.headlessServices;
  }

  public get networkConfigId(): string | undefined {
    return this.metadata.networkConfigId;
  }

  public get resourceLimits(): SandboxResourceSpec | undefined {
    return cloneResourceSpec(this.metadata.resourceLimits);
  }

  public get resourceRequests(): SandboxResourceSpec | undefined {
    return cloneResourceSpec(this.metadata.resourceRequests);
  }

  public get runnerGroupId(): string | undefined {
    return this.metadata.runnerGroupId;
  }

  public get runnerId(): string | undefined {
    return this.metadata.runnerId;
  }

  public get serviceAddresses(): readonly TlsPassthroughEndpointStatus[] | undefined {
    return this.metadata.serviceAddresses?.map((service) => ({ ...service }));
  }

  public get serviceEndpoints(): readonly HttpsEndpointStatus[] | undefined {
    return this.metadata.serviceEndpoints?.map((service) => ({ ...service }));
  }

  public get serviceUrls(): readonly ServiceUrl[] | undefined {
    return this.metadata.serviceUrls?.map((service) => ({ ...service }));
  }

  public get startedAt(): Date | undefined {
    return this.metadata.startedAt === undefined ? undefined : new Date(this.metadata.startedAt);
  }

  public get status(): SandboxStatus | undefined {
    return this.metadata.status;
  }

  public get statusReason(): string | undefined {
    return this.metadata.statusReason;
  }

  public get statusUpdatedAt(): Date | undefined {
    return this.statusUpdatedAtMs === undefined ? undefined : new Date(this.statusUpdatedAtMs);
  }

  public async exec(command: CommandInput, options: ExecOptions = {}): Promise<ProcessResult> {
    return execCommand(this.runtime, command, options);
  }

  public async inspect(options: RequestOptions = {}): Promise<GetSandboxResult> {
    validateRequestOptions(options);

    const result = await this.runtime.transport.get({
      sandboxId: this.sandboxId,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });

    this.updateMetadata(result);
    return {
      ...result,
      ...cloneServiceDerivedFields(this.metadata),
    };
  }

  public async getStatus(options: RequestOptions = {}): Promise<SandboxStatus> {
    const result = await this.inspect(options);
    return result.status;
  }

  public async shell(options: ShellOptions = {}): Promise<TerminalSession> {
    return startShell(this.runtime, options);
  }

  public async wait(options: WaitOptions = {}): Promise<PublicSandbox> {
    // Cast preserves test-only WaitForSandboxOptions fields (e.g. initialIntervalMs)
    // when callers pass a widened object through the public WaitOptions signature.
    await waitForSandbox(
      this.runtime,
      { ...(options as WaitForSandboxOptions), ...this.startupPollOptions() },
      (metadata) => {
        this.updateMetadata(metadata);
      },
    );
    return this;
  }

  public async snapshot(options: SnapshotOptions = {}): Promise<FileSystemSnapshotResult> {
    // Read public fields by name. Object spread drops prototype getters.
    const {
      scope,
      snapshotScope,
      requestId,
      retryBudgetMs,
      signal,
      timeoutMs,
      initialIntervalMs,
      now,
      random,
      sleep,
    } = options as CaptureFileSystemSnapshotOptions & { readonly snapshotScope?: unknown };
    return captureFileSystemSnapshot(
      this.runtime,
      {
        ...this.startupPollOptions(),
        ...(scope === undefined ? {} : { scope }),
        ...(snapshotScope === undefined ? {} : { snapshotScope }),
        ...(requestId === undefined ? {} : { requestId }),
        ...(retryBudgetMs === undefined ? {} : { retryBudgetMs }),
        ...(signal === undefined ? {} : { signal }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        ...(initialIntervalMs === undefined ? {} : { initialIntervalMs }),
        ...(now === undefined ? {} : { now }),
        ...(random === undefined ? {} : { random }),
        ...(sleep === undefined ? {} : { sleep }),
      },
      (metadata) => {
        this.updateMetadata(metadata);
      },
    );
  }

  public async stop(input: StopOptions = {}): Promise<void> {
    // Resolve getters before joining a stop. Validation and dispatch must see
    // the same values even if the caller changes the input during the first RPC.
    const {
      snapshotOnStop: requested,
      snapshotScope,
      scope: misplacedScope,
      requestId,
      waitForSnapshot,
      missingOk,
      gracefulShutdownSeconds,
      timeoutMs,
      signal,
    } = input as StopOptions & { readonly scope?: unknown };
    const options: StopOptions = {
      ...(requested === undefined ? {} : { snapshotOnStop: requested }),
      ...(misplacedScope === undefined ? {} : { scope: misplacedScope }),
      ...(snapshotScope === undefined ? {} : { snapshotScope }),
      ...(requestId === undefined ? {} : { requestId }),
      ...(waitForSnapshot === undefined ? {} : { waitForSnapshot }),
      ...(missingOk === undefined ? {} : { missingOk }),
      ...(gracefulShutdownSeconds === undefined ? {} : { gracefulShutdownSeconds }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(signal === undefined ? {} : { signal }),
    };
    validateStopOptions(options);
    const snapshotOnStop = options.snapshotOnStop === true;
    const scope = snapshotOnStop ? (options.snapshotScope ?? "tenant_org") : undefined;
    if (scope !== undefined) {
      this.rejectUnsatisfiableSnapshotOnStop(scope);
    }
    this.startupPollStartedAt = undefined;

    if (this.sharedStop === undefined) {
      // First caller's lifecycle RPC options win; missingOk is applied per waiter below.
      const attempt: StopAttempt = { accepted: false };
      const promise = this.runSharedStop(options, attempt);
      this.sharedStop = { promise, scope };
      // A stop that fails before the server accepted it changed nothing, so
      // drop it: a later stop() on this handle sends a new request. Once
      // accepted, the outcome stays on the handle. Registered before any
      // waiter, so it runs before a waiter's own rejection handling.
      promise.catch(() => {
        if (!attempt.accepted && this.sharedStop?.promise === promise) {
          this.sharedStop = undefined;
        }
      });
    }

    try {
      await awaitWithRequestOptions(this.sharedStop.promise, options, {
        operation: STOP_OPERATION,
        sandboxId: this.sandboxId,
        timeoutMessage: `Timed out waiting for sandbox '${this.sandboxId}' to reach a terminal status.`,
      });
    } catch (error) {
      if (options.missingOk === true && isSandboxNotFound(error)) {
        if (snapshotOnStop) {
          throw this.snapshotOnStopConflict("the sandbox was not found.", error);
        }
        return;
      }
      throw error;
    }
  }

  /**
   * Stop coalesces callers onto one shared stop, so a snapshot request may
   * only start a new stop or join a snapshot stop. Anything else would end
   * the sandbox without the snapshot the caller asked for.
   */
  private rejectUnsatisfiableSnapshotOnStop(scope: ResourceScope): void {
    if (this.sharedStop !== undefined) {
      if (this.sharedStop.scope === undefined) {
        throw this.snapshotOnStopConflict("a plain stop() already started on this handle.");
      }
      if (this.sharedStop.scope !== scope) {
        throw this.snapshotOnStopConflict(
          "a stop with a different snapshot scope already started.",
        );
      }
      return;
    }
    const status = this.metadata.status;
    if (status === "terminating") {
      throw this.snapshotOnStopConflict("the sandbox is already terminating.");
    }
    if (status !== undefined && TERMINAL_STATUSES.has(status)) {
      throw this.snapshotOnStopConflict("the sandbox has already stopped.");
    }
  }

  private snapshotOnStopConflict(
    detail: string,
    cause?: unknown,
  ): CWSandboxSnapshotOnStopConflictError {
    const reason =
      cause instanceof CWSandboxTransportError && cause.domain === CWSANDBOX_ERROR_DOMAIN
        ? cause.reason
        : undefined;
    return new CWSandboxSnapshotOnStopConflictError(`Cannot snapshot on stop: ${detail}`, {
      operation: STOP_OPERATION,
      sandboxId: this.sandboxId,
      ...(cause === undefined ? {} : { cause }),
      ...(reason === undefined ? {} : { domain: CWSANDBOX_ERROR_DOMAIN, reason }),
    });
  }

  private async runSharedStop(options: StopOptions, attempt: StopAttempt): Promise<void> {
    const snapshotOnStop = options.snapshotOnStop === true;
    // Do not forward a waiter's timeout or signal to either shared RPC:
    // one waiter giving up must not cancel the shared stop.
    const current = await this.runtime.transport.get({
      sandboxId: this.sandboxId,
      retryHintedUnavailable: true,
      ...(snapshotOnStop ? { includeScratchVolumeNames: true } : {}),
    });
    this.updateMetadata(current);
    const status = current.status;

    if (snapshotOnStop) {
      // Sent even to a sandbox that is stopping or stopped: the server rejects
      // it, unless `requestId` replays a snapshot stop that was accepted.
      await this.stopWithSnapshot(
        options,
        current.scratchVolumeNames ?? this.runtime.scratchVolumeNames ?? [],
        attempt,
      );
    } else if (TERMINAL_STATUSES.has(status)) {
      return;
    } else if (status === "terminating") {
      // Already stopping: nothing left to send.
      attempt.accepted = true;
    } else {
      const outcome = await this.runtime.transport.stop({
        sandboxId: this.sandboxId,
        gracefulShutdownSeconds:
          options.gracefulShutdownSeconds ?? DEFAULT_GRACEFUL_SHUTDOWN_SECONDS,
        ...(options.missingOk === true ? { allowMissing: true } : {}),
      });
      attempt.accepted = true;
      if (outcome !== undefined && "alreadyGone" in outcome) {
        // A retried stop found the sandbox gone: it is stopped, and polling for
        // a terminal status would only report it missing.
        this.updateMetadata({ sandboxId: this.sandboxId, status: "terminated" });
        return;
      }
    }

    await waitForSandbox(
      this.runtime,
      {
        retryNotFoundAfterStop: true,
        targetStatus: "terminal",
        unbounded: true,
      },
      (metadata) => {
        this.updateMetadata(metadata);
      },
    );
  }

  /**
   * The server takes the snapshot, then applies the grace period, so the RPC
   * deadline covers the archive budget plus the grace period.
   */
  private async stopWithSnapshot(
    options: StopOptions,
    scratchVolumeNames: readonly string[],
    attempt: StopAttempt,
  ): Promise<void> {
    if (scratchVolumeNames.length === 0) {
      throw new CWSandboxSnapshotError(
        "Cannot snapshot on stop: the sandbox has no scratch volumes.",
        { operation: STOP_OPERATION, sandboxId: this.sandboxId },
      );
    }
    const gracefulShutdownSeconds =
      options.gracefulShutdownSeconds ?? DEFAULT_GRACEFUL_SHUTDOWN_SECONDS;
    let outcome: Awaited<ReturnType<SandboxTransport["stop"]>>;
    try {
      outcome = await this.runtime.transport.stop({
        sandboxId: this.sandboxId,
        gracefulShutdownSeconds,
        snapshotVolumes: scratchVolumeNames,
        ...(options.snapshotScope === undefined ? {} : { snapshotScope: options.snapshotScope }),
        timeoutMs:
          DEFAULT_SNAPSHOT_TIMEOUT_MS +
          gracefulShutdownSeconds * 1000 +
          SNAPSHOT_STOP_CLIENT_SLACK_MS,
        ...(options.missingOk === true ? { allowMissing: true } : {}),
        ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
      });
    } catch (error) {
      if (
        error instanceof CWSandboxTransportError &&
        error.domain === CWSANDBOX_ERROR_DOMAIN &&
        error.reason === CWSANDBOX_INVALID_REQUEST
      ) {
        throw this.snapshotOnStopConflict(
          "the server refused it because the sandbox is missing, stopping, or stopped.",
          error,
        );
      }
      throw error;
    }

    const snapshotIds =
      outcome !== undefined && "fileSystemSnapshotIds" in outcome
        ? outcome.fileSystemSnapshotIds
        : [];
    const [snapshotId] = snapshotIds;
    if (snapshotId === undefined) {
      if (options.missingOk === true) {
        throw this.snapshotOnStopConflict("the sandbox was not found.");
      }
      return;
    }
    attempt.accepted = true;
    this.snapshotOnStopId = snapshotId;
    if (options.waitForSnapshot !== false) {
      for (const id of snapshotIds) {
        await waitForExistingSnapshot(this.runtime, id);
      }
    }
  }

  public async updateNetwork(
    network: NetworkOptions,
    options: UpdateNetworkConfigOptions = {},
  ): Promise<NetworkConfigResult> {
    validateRequestOptions(options);
    const deadline = options.timeoutMs === undefined ? undefined : Date.now() + options.timeoutMs;
    const remaining = (): RequestOptions => ({
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(deadline === undefined ? {} : { timeoutMs: Math.max(1, deadline - Date.now()) }),
    });

    let networkConfigId = this.metadata.networkConfigId;
    if (networkConfigId === undefined) {
      networkConfigId = (await this.inspect(remaining())).networkConfigId;
    }
    if (networkConfigId === undefined) {
      throw new CWSandboxValidationError(
        `Sandbox '${this.sandboxId}' has no NetworkConfig; the backend does not support network updates.`,
      );
    }

    const result = await updateNetworkConfigRecord(
      this.runtime.transport,
      networkConfigId,
      network,
      {
        ...options,
        ...remaining(),
      },
    );
    try {
      await this.inspect(remaining());
    } catch {
      // The update was applied; a failed refresh leaves cached fields stale
      // until the next inspect() rather than reporting the update as failed.
    }
    return result;
  }

  public async getBuildLogs(service: string, options: RequestOptions = {}): Promise<BuildLogs> {
    validateRequestOptions(options);
    if (typeof service !== "string" || service.length === 0) {
      throw new CWSandboxValidationError("service must be a non-empty Compose service name.");
    }
    const result = await this.runtime.transport.getBuildLogs({
      sandboxId: this.sandboxId,
      service,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    return new SandboxBuildLogs(this.sandboxId, result);
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    await this.stop();
  }

  public async delete(options: DeleteOptions = {}): Promise<void> {
    validateDeleteOptions(options);
    const { missingOk, ...requestOptions } = options;

    await ignoreMissingSandbox(
      this.runtime.transport.delete({
        ...requestOptions,
        sandboxId: this.sandboxId,
        ...(missingOk === true ? { allowMissing: true } : {}),
      }),
      missingOk === true,
    );
  }

  private startupPollOptions(): { readonly startupPollStartedAt?: number } {
    return this.startupPollStartedAt === undefined
      ? {}
      : { startupPollStartedAt: this.startupPollStartedAt };
  }

  private updateMetadata(metadata: SandboxMetadata): void {
    if (metadata.status !== undefined && !STARTING_STATUSES.has(metadata.status)) {
      this.startupPollStartedAt = undefined;
    }
    const serviceAddresses = mergeServiceAddresses(this.metadata, metadata);
    const exposedPorts = mergeExposedPorts(this.metadata.exposedPorts, metadata.exposedPorts);
    const { serviceAddresses: _ignored, ...metadataWithoutAddresses } = metadata;
    const previousClone = cloneMetadata(this.metadata);
    const incomingClone = cloneMetadata(metadata);
    // Status read-back fields describe the latest response only: an omitted
    // field clears the handle value instead of keeping a stale one (Python
    // replaces them on every response too).
    const {
      attachedVolumeIds: _previousVolumes,
      containerStatuses: _previousContainers,
      dnsEgressNames: _previousDns,
      effectiveEgress: _previousEgress,
      effectiveIngress: _previousIngress,
      effectiveRuntimeClass: _previousRuntimeClass,
      ...previousWithoutReadBack
    } = previousClone;
    const { dnsEgressNames: incomingDns, ...incomingWithoutDns } = incomingClone;
    this.metadata = {
      ...previousWithoutReadBack,
      ...incomingWithoutDns,
      tags: [...(metadata.tags ?? [])],
      sandboxId: this.sandboxId,
      ...cloneServiceDerivedFields(metadataWithoutAddresses),
      ...(exposedPorts === undefined ? {} : { exposedPorts }),
      ...(serviceAddresses === undefined ? {} : { serviceAddresses }),
      ...(incomingDns !== undefined && incomingDns.length > 0
        ? { dnsEgressNames: [...incomingDns] }
        : {}),
    };
    this.statusUpdatedAtMs = Date.now();
  }
}

function awaitWithRequestOptions(
  promise: Promise<void>,
  options: RequestOptions,
  details: {
    readonly operation: string;
    readonly sandboxId: string;
    readonly timeoutMessage: string;
  },
): Promise<void> {
  if (options.timeoutMs === undefined && options.signal === undefined) {
    return promise;
  }

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const cleanup = (): void => {
      if (timeout !== undefined) {
        clearTimeout(timeout);
      }
      options.signal?.removeEventListener("abort", onAbort);
    };
    const settle = (callback: () => void): void => {
      if (settled) {
        return;
      }

      settled = true;
      cleanup();
      callback();
    };
    const onAbort = (): void => {
      try {
        options.signal?.throwIfAborted();
      } catch (error) {
        settle(() => reject(error));
      }
    };

    if (options.timeoutMs !== undefined) {
      timeout = setTimeout(() => {
        settle(() =>
          reject(
            new CWSandboxTimeoutError(details.timeoutMessage, {
              operation: details.operation,
              sandboxId: details.sandboxId,
            }),
          ),
        );
      }, options.timeoutMs);
    }

    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted === true) {
      onAbort();
      return;
    }

    void promise.then(
      () => {
        settle(() => resolve());
      },
      (error: unknown) => {
        settle(() => reject(error));
      },
    );
  });
}

function cloneResourceSpec(spec: SandboxResourceSpec | undefined): SandboxResourceSpec | undefined {
  if (spec === undefined) {
    return undefined;
  }
  return spec.gpu === undefined ? { ...spec } : { ...spec, gpu: { ...spec.gpu } };
}

function cloneExposedPorts(
  ports: readonly SandboxExposedPort[] | undefined,
): readonly SandboxExposedPort[] | undefined {
  return ports === undefined ? undefined : ports.map((port) => ({ ...port }));
}

function cloneServiceUrls(
  urls: readonly ServiceUrl[] | undefined,
): readonly ServiceUrl[] | undefined {
  return urls === undefined ? undefined : urls.map((service) => ({ ...service }));
}

function cloneServiceEndpoints(
  endpoints: readonly HttpsEndpointStatus[] | undefined,
): readonly HttpsEndpointStatus[] | undefined {
  return endpoints === undefined ? undefined : endpoints.map((service) => ({ ...service }));
}

function mergeExposedPorts(
  previous: readonly SandboxExposedPort[] | undefined,
  incoming: readonly SandboxExposedPort[] | undefined,
): readonly SandboxExposedPort[] | undefined {
  if (incoming !== undefined && incoming.length > 0) {
    return cloneExposedPorts(incoming);
  }
  return cloneExposedPorts(previous);
}

function cloneServiceAddresses(
  addresses: readonly TlsPassthroughEndpointStatus[] | undefined,
): readonly TlsPassthroughEndpointStatus[] | undefined {
  return addresses === undefined ? undefined : addresses.map((service) => ({ ...service }));
}

function cloneServiceDerivedFields(
  metadata: SandboxMetadata | undefined,
): Pick<SandboxMetadata, "exposedPorts" | "serviceAddresses" | "serviceEndpoints" | "serviceUrls"> {
  const exposedPorts = cloneExposedPorts(metadata?.exposedPorts);
  const serviceAddresses = cloneServiceAddresses(metadata?.serviceAddresses);
  const serviceEndpoints = cloneServiceEndpoints(metadata?.serviceEndpoints);
  const serviceUrls = cloneServiceUrls(metadata?.serviceUrls);
  return {
    ...(exposedPorts === undefined ? {} : { exposedPorts }),
    ...(serviceAddresses === undefined ? {} : { serviceAddresses }),
    ...(serviceEndpoints === undefined ? {} : { serviceEndpoints }),
    ...(serviceUrls === undefined ? {} : { serviceUrls }),
  };
}

function serviceAddressKey(port: number, name: string | undefined): string {
  return `${String(port)}\0${name ?? ""}`;
}

function mergeServiceAddresses(
  previous: SandboxMetadata,
  incoming: SandboxMetadata,
): readonly TlsPassthroughEndpointStatus[] | undefined {
  if (incoming.status === undefined || !ADDRESS_RETAIN_STATUSES.has(incoming.status)) {
    return undefined;
  }

  const livePorts = incoming.exposedPorts;
  if (livePorts === undefined && incoming.serviceAddresses === undefined) {
    return undefined;
  }

  const live = new Set((livePorts ?? []).map((port) => serviceAddressKey(port.port, port.name)));
  for (const entry of incoming.serviceAddresses ?? []) {
    live.add(serviceAddressKey(entry.port, entry.name));
  }

  const byKey = new Map<string, TlsPassthroughEndpointStatus>();
  for (const entry of previous.serviceAddresses ?? []) {
    const key = serviceAddressKey(entry.port, entry.name);
    if (live.has(key)) {
      byKey.set(key, entry);
    }
  }
  for (const entry of incoming.serviceAddresses ?? []) {
    byKey.set(serviceAddressKey(entry.port, entry.name), { ...entry });
  }

  const merged: TlsPassthroughEndpointStatus[] = [];
  const seen = new Set<string>();
  for (const port of livePorts ?? []) {
    const key = serviceAddressKey(port.port, port.name);
    const entry = byKey.get(key);
    if (entry !== undefined && !seen.has(key)) {
      merged.push({ ...entry });
      seen.add(key);
    }
  }
  for (const entry of incoming.serviceAddresses ?? []) {
    const key = serviceAddressKey(entry.port, entry.name);
    if (!seen.has(key)) {
      merged.push({ ...entry });
      seen.add(key);
    }
  }

  return merged.length === 0 ? undefined : merged;
}

function createTimeEndpointShareToken(
  metadata: SandboxMetadata | StartSandboxResult | undefined,
): string | undefined {
  if (metadata === undefined || !("endpointShareToken" in metadata)) {
    return undefined;
  }
  const token = metadata.endpointShareToken;
  return token === undefined || token === "" ? undefined : token;
}

function cloneCidrBlock(block: CidrBlock): CidrBlock {
  return {
    cidr: block.cidr,
    ...(block.exceptCidrs === undefined ? {} : { exceptCidrs: [...block.exceptCidrs] }),
  };
}

function clonePorts(ports: readonly PortRange[] | undefined): {
  readonly ports?: readonly PortRange[];
} {
  return ports === undefined ? {} : { ports: ports.map((port) => ({ ...port })) };
}

function cloneEgressRules(
  rules: readonly EffectiveEgressRule[] | undefined,
): readonly EffectiveEgressRule[] | undefined {
  return rules?.map((rule) => ({
    ...rule,
    ...(rule.cidr === undefined ? {} : { cidr: cloneCidrBlock(rule.cidr) }),
    ...(rule.selector === undefined
      ? {}
      : {
          selector: {
            podLabels: { ...rule.selector.podLabels },
            ...(rule.selector.namespaceLabels === undefined
              ? {}
              : { namespaceLabels: { ...rule.selector.namespaceLabels } }),
          },
        }),
    ...clonePorts(rule.ports),
  }));
}

function cloneIngressRules(
  rules: readonly EffectiveIngressRule[] | undefined,
): readonly EffectiveIngressRule[] | undefined {
  return rules?.map((rule) => ({
    ...rule,
    ...(rule.cidr === undefined ? {} : { cidr: cloneCidrBlock(rule.cidr) }),
    ...clonePorts(rule.ports),
  }));
}

function cloneContainers(containers: readonly Container[]): readonly Container[] {
  return containers.map((container) => ({
    ...container,
    ...(container.args === undefined ? {} : { args: [...container.args] }),
    ...(container.environmentVariables === undefined
      ? {}
      : { environmentVariables: { ...container.environmentVariables } }),
    ...(container.volumeMounts === undefined
      ? {}
      : { volumeMounts: container.volumeMounts.map((mount) => ({ ...mount })) }),
    ...(container.secrets === undefined
      ? {}
      : { secrets: container.secrets.map((secret) => ({ ...secret })) }),
  }));
}

function cloneMetadata(metadata: SandboxMetadata | undefined): Partial<SandboxMetadata> {
  if (metadata === undefined) {
    return {};
  }
  const effectiveEgress = cloneEgressRules(metadata.effectiveEgress);
  const effectiveIngress = cloneIngressRules(metadata.effectiveIngress);

  return {
    ...(metadata.control === undefined ? {} : { control: metadata.control }),
    ...(metadata.attachedVolumeIds === undefined
      ? {}
      : { attachedVolumeIds: [...metadata.attachedVolumeIds] }),
    ...(metadata.containerStatuses === undefined
      ? {}
      : { containerStatuses: metadata.containerStatuses.map((row) => ({ ...row })) }),
    ...(metadata.containers === undefined
      ? {}
      : { containers: cloneContainers(metadata.containers) }),
    ...(metadata.displayName === undefined ? {} : { displayName: metadata.displayName }),
    ...(metadata.dnsEgressNames === undefined
      ? {}
      : { dnsEgressNames: [...metadata.dnsEgressNames] }),
    ...(effectiveEgress === undefined ? {} : { effectiveEgress }),
    ...(effectiveIngress === undefined ? {} : { effectiveIngress }),
    ...(metadata.effectiveRuntimeClass === undefined
      ? {}
      : { effectiveRuntimeClass: metadata.effectiveRuntimeClass }),
    ...(metadata.effectiveDnsEgress === undefined
      ? {}
      : { effectiveDnsEgress: metadata.effectiveDnsEgress }),
    ...(metadata.tags === undefined ? {} : { tags: [...metadata.tags] }),
    ...(metadata.createdAt === undefined ? {} : { createdAt: new Date(metadata.createdAt) }),
    ...(metadata.exitCode === undefined ? {} : { exitCode: metadata.exitCode }),
    ...(metadata.headlessServices === undefined
      ? {}
      : { headlessServices: metadata.headlessServices }),
    ...(metadata.networkConfigId === undefined
      ? {}
      : { networkConfigId: metadata.networkConfigId }),
    ...(metadata.resourceLimits === undefined
      ? {}
      : { resourceLimits: { ...metadata.resourceLimits } }),
    ...(metadata.resourceRequests === undefined
      ? {}
      : { resourceRequests: { ...metadata.resourceRequests } }),
    ...(metadata.runnerGroupId === undefined ? {} : { runnerGroupId: metadata.runnerGroupId }),
    ...(metadata.runnerId === undefined ? {} : { runnerId: metadata.runnerId }),
    sandboxId: metadata.sandboxId,
    ...(metadata.startedAt === undefined ? {} : { startedAt: new Date(metadata.startedAt) }),
    ...(metadata.status === undefined ? {} : { status: metadata.status }),
    ...(metadata.statusReason === undefined ? {} : { statusReason: metadata.statusReason }),
  };
}
