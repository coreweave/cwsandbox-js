// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type { ProcessResult } from "./public/commands.js";

export type CWSandboxErrorCode =
  | "authentication_error"
  | "configuration_error"
  | "execution_error"
  | "not_found"
  | "not_implemented"
  | "resource_exhausted"
  | "sandbox_failed"
  | "sandbox_terminated"
  | "terminal_state_unavailable"
  | "timeout_error"
  | "transport_error"
  | "unavailable"
  | "validation_error";

export type CWSandboxTransportKind = "fetch" | "grpc" | "http";

/**
 * One `google.rpc.BadRequest.FieldViolation`. `description` falls back to the
 * violation's localized message, then its reason, when the server leaves it empty.
 */
export interface FieldViolation {
  readonly field: string;
  readonly description: string;
}

export interface CWSandboxTransportErrorOptions extends ErrorOptions {
  /**
   * AIP-193 `ErrorInfo.domain` when present on the transport failure.
   */
  readonly domain?: string;
  /**
   * Field violations from `google.rpc.BadRequest` details, in server order.
   */
  readonly fieldViolations?: readonly FieldViolation[];
  /**
   * Path involved in a file operation. Caller-supplied values win over
   * `metadata.filepath` when constructing `CWSandboxFileError`.
   */
  readonly filepath?: string;
  /**
   * File-system snapshot the operation involved, when known. Exposed by the
   * transport errors, including the snapshot error classes, and by
   * `CWSandboxNotImplementedError`.
   */
  readonly fileSystemSnapshotId?: string;
  /**
   * AIP-193 `ErrorInfo.metadata` map. Always treated as a string map; omit or
   * pass `{}` when no ErrorInfo metadata was present.
   */
  readonly metadata?: Readonly<Record<string, string>>;
  readonly operation?: string;
  /**
   * AIP-193 `ErrorInfo.reason` when present (e.g. `CWSANDBOX_SANDBOX_NOT_FOUND`).
   */
  readonly reason?: string;
  /**
   * Suggested client retry delay from `google.rpc.RetryInfo`, in milliseconds.
   */
  readonly retryDelayMs?: number;
  readonly sandboxId?: string;
  readonly transport?: CWSandboxTransportKind;
  readonly transportCode?: number | string;
}

export class CWSandboxError extends Error {
  public readonly code: CWSandboxErrorCode;

  public constructor(message: string, code: CWSandboxErrorCode, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.name = "CWSandboxError";
  }
}

export function isCWSandboxError(error: unknown): error is CWSandboxError {
  return error instanceof CWSandboxError;
}

export class CWSandboxConfigurationError extends CWSandboxError {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, "configuration_error", options);
    this.name = "CWSandboxConfigurationError";
  }
}

export class CWSandboxNotImplementedError extends CWSandboxError {
  public readonly domain: string | undefined;
  /**
   * `google.rpc.BadRequest` field violations. Always present; empty when the
   * failure carried none.
   */
  public readonly fieldViolations: readonly FieldViolation[];
  /** File-system snapshot the operation involved, when known. */
  public readonly fileSystemSnapshotId: string | undefined;
  /**
   * AIP-193 `ErrorInfo.metadata` map. Always present; empty when the failure
   * carried no ErrorInfo metadata.
   */
  public readonly metadata: Readonly<Record<string, string>>;
  public readonly operation: string | undefined;
  public readonly reason: string | undefined;
  public readonly retryDelayMs: number | undefined;
  public readonly sandboxId: string | undefined;
  public readonly transport: CWSandboxTransportKind | undefined;
  public readonly transportCode: number | string | undefined;

  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, "not_implemented", options);
    this.name = "CWSandboxNotImplementedError";
    this.domain = options.domain;
    this.fieldViolations = options.fieldViolations ?? [];
    this.fileSystemSnapshotId = options.fileSystemSnapshotId;
    this.metadata = options.metadata ?? {};
    this.operation = options.operation;
    this.reason = options.reason;
    this.retryDelayMs = options.retryDelayMs;
    this.sandboxId = options.sandboxId;
    this.transport = options.transport;
    this.transportCode = options.transportCode;
  }
}

/**
 * Command or stream execution failure (Python `SandboxExecutionError` peer).
 *
 * Command `check: true` failures construct with a `ProcessResult`. Stream-channel
 * subclasses may omit `result` (Python `exec_result` is often `None`).
 */
export class CWSandboxExecutionError extends CWSandboxError {
  public readonly result: ProcessResult | undefined;

  public constructor(result: ProcessResult, options?: ErrorOptions);
  public constructor(message: string, options?: ErrorOptions);
  public constructor(resultOrMessage: ProcessResult | string, options?: ErrorOptions) {
    if (typeof resultOrMessage === "string") {
      super(resultOrMessage, "execution_error", options);
      this.result = undefined;
    } else {
      super(
        `Command '${resultOrMessage.command.join(" ")}' exited with code ${resultOrMessage.exitCode}.`,
        "execution_error",
        options,
      );
      this.result = resultOrMessage;
    }
    this.name = "CWSandboxExecutionError";
  }
}

/**
 * Stream ended early because the consumer did not keep up (Python
 * `SandboxStreamBackpressureError` peer). Subclasses `CWSandboxExecutionError`
 * so `instanceof CWSandboxExecutionError` matches Python's hierarchy.
 * `streamCode` is an ExecStreamError channel code (typically
 * `STREAM_BACKPRESSURE`), not an AIP-193 `reason`.
 */
export class CWSandboxStreamBackpressureError extends CWSandboxExecutionError {
  public readonly streamCode: string;

  public constructor(
    message: string,
    options: ErrorOptions & { readonly streamCode?: string } = {},
  ) {
    super(message, options);
    this.name = "CWSandboxStreamBackpressureError";
    this.streamCode = options.streamCode ?? "STREAM_BACKPRESSURE";
  }
}

/**
 * Command completed but some output was lost in transit (Python
 * `SandboxStreamTruncatedError` peer). `streamCode` is typically
 * `STREAM_TRUNCATED`, not an AIP-193 `reason`.
 */
export class CWSandboxStreamTruncatedError extends CWSandboxExecutionError {
  public readonly streamCode: string;

  public constructor(
    message: string,
    options: ErrorOptions & { readonly streamCode?: string } = {},
  ) {
    super(message, options);
    this.name = "CWSandboxStreamTruncatedError";
    this.streamCode = options.streamCode ?? "STREAM_TRUNCATED";
  }
}

export class CWSandboxTransportError extends CWSandboxError {
  public readonly domain: string | undefined;
  /**
   * `google.rpc.BadRequest` field violations. Always present; empty when the
   * failure carried none.
   */
  public readonly fieldViolations: readonly FieldViolation[];
  /** File-system snapshot the operation involved, when known. */
  public readonly fileSystemSnapshotId: string | undefined;
  /**
   * AIP-193 `ErrorInfo.metadata` map. Always present; empty when the failure
   * carried no ErrorInfo metadata.
   */
  public readonly metadata: Readonly<Record<string, string>>;
  public readonly operation: string | undefined;
  public readonly reason: string | undefined;
  public readonly retryDelayMs: number | undefined;
  public readonly sandboxId: string | undefined;
  public readonly transport: CWSandboxTransportKind | undefined;
  public readonly transportCode: number | string | undefined;

  public constructor(
    message: string,
    options: CWSandboxTransportErrorOptions = {},
    code: CWSandboxErrorCode = "transport_error",
  ) {
    super(message, code, options);
    this.name = "CWSandboxTransportError";
    this.domain = options.domain;
    this.fieldViolations = options.fieldViolations ?? [];
    this.fileSystemSnapshotId = options.fileSystemSnapshotId;
    this.metadata = options.metadata ?? {};
    this.operation = options.operation;
    this.reason = options.reason;
    this.retryDelayMs = options.retryDelayMs;
    this.sandboxId = options.sandboxId;
    this.transport = options.transport;
    this.transportCode = options.transportCode;
  }
}

export class CWSandboxAuthenticationError extends CWSandboxTransportError {
  public constructor(message: string, options?: CWSandboxTransportErrorOptions) {
    super(message, options, "authentication_error");
    this.name = "CWSandboxAuthenticationError";
  }
}

export class CWSandboxNotFoundError extends CWSandboxTransportError {
  public constructor(message: string, options?: CWSandboxTransportErrorOptions) {
    super(message, options, "not_found");
    this.name = "CWSandboxNotFoundError";
  }
}

/**
 * Stop (or observe-after-stop) succeeded from the client's point of view, but
 * the backend never reported a terminal sandbox status within the retry budget.
 */
export class CWSandboxTerminalStateUnavailableError extends CWSandboxTransportError {
  public constructor(message: string, options?: CWSandboxTransportErrorOptions) {
    super(message, options, "terminal_state_unavailable");
    this.name = "CWSandboxTerminalStateUnavailableError";
  }
}

export class CWSandboxTimeoutError extends CWSandboxTransportError {
  public constructor(message: string, options?: CWSandboxTransportErrorOptions) {
    super(message, options, "timeout_error");
    this.name = "CWSandboxTimeoutError";
  }
}

/**
 * The sandbox service is transiently unavailable (gRPC `UNAVAILABLE` or an
 * unavailable AIP-193 reason).
 *
 * `delete()`, Gateway `files.read()`, and each of `stop()`'s status check and
 * Stop RPC already retry it (up to 3 calls each) when the server sent gRPC
 * `UNAVAILABLE` with a `RetryInfo` delay of at most 10s; when thrown from
 * those, it is the last call's error. Wait polling and snapshot operations
 * have their own retry. Other operations add no retry for it.
 */
export class CWSandboxUnavailableError extends CWSandboxTransportError {
  public constructor(message: string, options?: CWSandboxTransportErrorOptions) {
    super(message, options, "unavailable");
    this.name = "CWSandboxUnavailableError";
  }
}

export class CWSandboxResourceExhaustedError extends CWSandboxTransportError {
  public constructor(message: string, options?: CWSandboxTransportErrorOptions) {
    super(message, options, "resource_exhausted");
    this.name = "CWSandboxResourceExhaustedError";
  }
}

/**
 * File operation failure in the sandbox (Python `SandboxFileError` parity).
 * Prefer switching on `reason` for AIP-193 file reasons.
 */
export class CWSandboxFileError extends CWSandboxTransportError {
  public readonly filepath: string | undefined;

  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxFileError";
    const fromMetadata = options.metadata?.["filepath"];
    this.filepath =
      options.filepath ?? (typeof fromMetadata === "string" ? fromMetadata : undefined);
  }
}

/**
 * Base class for terminal file-system snapshot failures (Python
 * `SandboxSnapshotError` peer). Retryable or timeout snapshot failures keep
 * their `CWSandboxUnavailableError` / `CWSandboxTimeoutError` parent instead;
 * use `isSnapshotError()` to match every snapshot failure.
 */
export class CWSandboxSnapshotError extends CWSandboxTransportError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxSnapshotError";
  }
}

/** A snapshot reached the failed state while waiting for it to become ready. */
export class CWSandboxSnapshotFailedError extends CWSandboxSnapshotError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotFailedError";
  }
}

/**
 * Requested scratch mount size exceeds the allowed maximum.
 * Emitted for trusted `CWSANDBOX_FSS_SIZE_EXCEEDED`.
 */
export class CWSandboxSnapshotSizeExceededError extends CWSandboxSnapshotError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotSizeExceededError";
  }
}

/**
 * Organization snapshot quota (count or storage) is exhausted.
 * Emitted for trusted `CWSANDBOX_FSS_QUOTA_EXCEEDED`. Fatal; not resource-exhausted.
 */
export class CWSandboxSnapshotQuotaExceededError extends CWSandboxSnapshotError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotQuotaExceededError";
  }
}

/**
 * Snapshot object bucket differs from the org's current FSS bucket.
 * Emitted for trusted `CWSANDBOX_FSS_BUCKET_MISMATCH`.
 */
export class CWSandboxSnapshotBucketMismatchError extends CWSandboxSnapshotError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotBucketMismatchError";
  }
}

/**
 * `stop({ snapshotOnStop: true })` could not take the snapshot: the sandbox is
 * already stopping, stopped, or missing, or a plain `stop()` already started on
 * this handle. Thrown instead of stopping the sandbox without a snapshot.
 */
export class CWSandboxSnapshotOnStopConflictError extends CWSandboxSnapshotError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotOnStopConflictError";
  }
}

/**
 * The NetworkConfig is bound to another running sandbox (create, delete).
 * Emitted for trusted `CWSANDBOX_NETWORK_CONFIG_IN_USE`.
 */
export class CWSandboxNetworkConfigInUseError extends CWSandboxTransportError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxNetworkConfigInUseError";
  }
}

/**
 * The Volume is still in use, so it cannot be deleted yet. Emitted for
 * trusted `CWSANDBOX_VOLUME_IN_USE`.
 */
export class CWSandboxVolumeInUseError extends CWSandboxTransportError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxVolumeInUseError";
  }
}

/**
 * The organization has reached its Volume limit. Delete a Volume or ask for
 * a higher limit. Emitted for trusted `CWSANDBOX_VOLUME_QUOTA_EXCEEDED`.
 */
export class CWSandboxVolumeQuotaExceededError extends CWSandboxTransportError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxVolumeQuotaExceededError";
  }
}

/**
 * Another active sandbox in the organization already uses the requested
 * `displayName`. The name becomes free once that sandbox is terminal.
 * Emitted for trusted `CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE`.
 */
export class CWSandboxNameInUseError extends CWSandboxTransportError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxNameInUseError";
  }
}

/**
 * The resource changed since the supplied etag was read. Read it again and
 * retry the update. Emitted for trusted `CWSANDBOX_ETAG_MISMATCH`.
 */
export class CWSandboxEtagMismatchError extends CWSandboxTransportError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options, "transport_error");
    this.name = "CWSandboxEtagMismatchError";
  }
}

export class CWSandboxValidationError extends CWSandboxError {
  public constructor(message: string, options?: ErrorOptions) {
    super(message, "validation_error", options);
    this.name = "CWSandboxValidationError";
  }
}

/**
 * Sandbox failed to start or reached a fatal failed status during wait-until-running
 * (Python `SandboxFailedError` peer).
 */
export class CWSandboxFailedError extends CWSandboxError {
  public readonly operation: string | undefined;
  public readonly sandboxId: string | undefined;

  public constructor(
    message: string,
    options: { readonly operation?: string; readonly sandboxId?: string } & ErrorOptions = {},
  ) {
    super(message, "sandbox_failed", options);
    this.name = "CWSandboxFailedError";
    this.operation = options.operation;
    this.sandboxId = options.sandboxId;
  }
}

/**
 * Sandbox was terminated during wait-until-running (Python `SandboxTerminatedError` peer).
 */
export class CWSandboxTerminatedError extends CWSandboxError {
  public readonly operation: string | undefined;
  public readonly sandboxId: string | undefined;

  public constructor(
    message: string,
    options: { readonly operation?: string; readonly sandboxId?: string } & ErrorOptions = {},
  ) {
    super(message, "sandbox_terminated", options);
    this.name = "CWSandboxTerminatedError";
    this.operation = options.operation;
    this.sandboxId = options.sandboxId;
  }
}

/** First-use snapshot storage is still being provisioned. */
export class CWSandboxSnapshotBucketProvisioningError extends CWSandboxUnavailableError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotBucketProvisioningError";
  }
}

/**
 * The snapshot backend is throttled or at its in-flight limit. Back off and retry.
 * Emitted for trusted `CWSANDBOX_FSS_BACKEND_THROTTLED` and `CWSANDBOX_FSS_INFLIGHT_LIMIT`.
 */
export class CWSandboxSnapshotBackendThrottledError extends CWSandboxUnavailableError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotBackendThrottledError";
  }
}

/**
 * The snapshot did not become ready within the wait budget
 * (`CWSANDBOX_FSS_WAIT_TIMEOUT`). It may still complete; check with `getSnapshot`.
 * `fileSystemSnapshotId` is unset when the deadline passed before create returned.
 */
export class CWSandboxSnapshotWaitTimeoutError extends CWSandboxTimeoutError {
  public constructor(message: string, options: CWSandboxTransportErrorOptions = {}) {
    super(message, options);
    this.name = "CWSandboxSnapshotWaitTimeoutError";
  }
}

/**
 * Recognize any snapshot failure: `CWSandboxSnapshotError` and its subclasses,
 * the provisioning, throttled and wait-timeout classes (which keep their
 * unavailable or timeout parent), and other errors with a trusted
 * `CWSANDBOX_FSS_*` reason. This does not imply that a failure is retryable.
 */
export function isSnapshotError(
  error: unknown,
): error is CWSandboxTransportError | CWSandboxNotImplementedError {
  return (
    error instanceof CWSandboxSnapshotError ||
    error instanceof CWSandboxSnapshotBucketProvisioningError ||
    error instanceof CWSandboxSnapshotBackendThrottledError ||
    error instanceof CWSandboxSnapshotWaitTimeoutError ||
    ((error instanceof CWSandboxTransportError || error instanceof CWSandboxNotImplementedError) &&
      error.domain === "cwsandbox.com" &&
      error.reason?.startsWith("CWSANDBOX_FSS_") === true)
  );
}
