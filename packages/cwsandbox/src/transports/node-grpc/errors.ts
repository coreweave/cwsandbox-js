// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError } from "@protobuf-ts/runtime-rpc";

import {
  CWSandboxAuthenticationError,
  type CWSandboxError,
  CWSandboxEtagMismatchError,
  CWSandboxFileError,
  CWSandboxNameInUseError,
  CWSandboxNetworkConfigInUseError,
  CWSandboxNotFoundError,
  CWSandboxNotImplementedError,
  CWSandboxResourceExhaustedError,
  CWSandboxSnapshotBackendThrottledError,
  CWSandboxSnapshotBucketMismatchError,
  CWSandboxSnapshotBucketProvisioningError,
  CWSandboxSnapshotQuotaExceededError,
  CWSandboxSnapshotSizeExceededError,
  CWSandboxSnapshotWaitTimeoutError,
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxUnavailableError,
  CWSandboxVolumeInUseError,
  CWSandboxVolumeQuotaExceededError,
  type CWSandboxTransportErrorOptions,
} from "../../errors.js";
import {
  CWSANDBOX_COMMAND_TIMEOUT,
  CWSANDBOX_ERROR_DOMAIN,
  CWSANDBOX_ETAG_MISMATCH,
  CWSANDBOX_FSS_BACKEND_THROTTLED,
  CWSANDBOX_FSS_BUCKET_MISMATCH,
  CWSANDBOX_FSS_BUCKET_PROVISIONING,
  CWSANDBOX_FSS_INFLIGHT_LIMIT,
  CWSANDBOX_FSS_NOT_FOUND,
  CWSANDBOX_FSS_NOT_SUPPORTED,
  CWSANDBOX_FSS_QUOTA_EXCEEDED,
  CWSANDBOX_FSS_SIZE_EXCEEDED,
  CWSANDBOX_FSS_WAIT_TIMEOUT,
  CWSANDBOX_NETWORK_CONFIG_IN_USE,
  CWSANDBOX_NETWORK_CONFIG_NOT_FOUND,
  CWSANDBOX_RUNNER_NOT_FOUND,
  CWSANDBOX_RUNNER_SHARD_RETIRING,
  CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE,
  CWSANDBOX_SANDBOX_NOT_FOUND,
  CWSANDBOX_VOLUME_IN_USE,
  CWSANDBOX_VOLUME_NOT_FOUND,
  CWSANDBOX_VOLUME_QUOTA_EXCEEDED,
  FILE_ERROR_REASONS,
  UNAVAILABLE_REASONS,
} from "../../internal/error-info.js";
import { parseStatusDetailsFromMetadata } from "./error-info.js";

export interface GrpcErrorContext {
  readonly filepath?: string;
  readonly fileSystemSnapshotId?: string;
  readonly operation: string;
  readonly sandboxId?: string;
}

export function mapGrpcError(error: unknown, context: GrpcErrorContext): CWSandboxError {
  if (error instanceof RpcError) {
    const details = grpcErrorOptions(error, context);
    const message = `${context.operation} failed: ${error.message}`;
    const trusted =
      details.domain === CWSANDBOX_ERROR_DOMAIN &&
      details.reason !== undefined &&
      details.reason.length > 0;

    if (trusted) {
      const reason = details.reason;
      if (FILE_ERROR_REASONS.has(reason)) {
        const filepath = context.filepath ?? details.metadata?.["filepath"];
        return new CWSandboxFileError(`File operation failed (${reason}): ${error.message}`, {
          ...details,
          ...(typeof filepath === "string" ? { filepath } : {}),
        });
      }
      if (
        reason === CWSANDBOX_SANDBOX_NOT_FOUND ||
        reason === CWSANDBOX_FSS_NOT_FOUND ||
        reason === CWSANDBOX_NETWORK_CONFIG_NOT_FOUND ||
        reason === CWSANDBOX_VOLUME_NOT_FOUND ||
        reason === CWSANDBOX_RUNNER_NOT_FOUND
      ) {
        return new CWSandboxNotFoundError(message, details);
      }
      if (reason === CWSANDBOX_FSS_NOT_SUPPORTED) {
        return new CWSandboxNotImplementedError(message, details);
      }
      if (reason === CWSANDBOX_FSS_SIZE_EXCEEDED) {
        return new CWSandboxSnapshotSizeExceededError(message, details);
      }
      if (reason === CWSANDBOX_FSS_QUOTA_EXCEEDED) {
        return new CWSandboxSnapshotQuotaExceededError(message, details);
      }
      if (reason === CWSANDBOX_FSS_BUCKET_MISMATCH) {
        return new CWSandboxSnapshotBucketMismatchError(message, details);
      }
      if (reason === CWSANDBOX_FSS_BUCKET_PROVISIONING) {
        return new CWSandboxSnapshotBucketProvisioningError(message, details);
      }
      if (reason === CWSANDBOX_NETWORK_CONFIG_IN_USE) {
        return new CWSandboxNetworkConfigInUseError(message, details);
      }
      if (reason === CWSANDBOX_VOLUME_IN_USE) {
        return new CWSandboxVolumeInUseError(message, details);
      }
      if (reason === CWSANDBOX_VOLUME_QUOTA_EXCEEDED) {
        return new CWSandboxVolumeQuotaExceededError(message, details);
      }
      if (reason === CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE) {
        return new CWSandboxNameInUseError(message, details);
      }
      if (reason === CWSANDBOX_ETAG_MISMATCH) {
        return new CWSandboxEtagMismatchError(message, details);
      }
      if (reason === CWSANDBOX_FSS_BACKEND_THROTTLED || reason === CWSANDBOX_FSS_INFLIGHT_LIMIT) {
        return new CWSandboxSnapshotBackendThrottledError(message, details);
      }
      if (reason === CWSANDBOX_FSS_WAIT_TIMEOUT) {
        return new CWSandboxSnapshotWaitTimeoutError(message, details);
      }
      if (UNAVAILABLE_REASONS.has(reason)) {
        return new CWSandboxUnavailableError(message, details);
      }
      if (reason === CWSANDBOX_COMMAND_TIMEOUT) {
        return new CWSandboxTimeoutError(message, details);
      }
    }

    switch (error.code) {
      case "UNAUTHENTICATED":
      case "PERMISSION_DENIED":
        return new CWSandboxAuthenticationError(message, details);
      case "NOT_FOUND":
        return new CWSandboxNotFoundError(message, details);
      case "DEADLINE_EXCEEDED":
        return new CWSandboxTimeoutError(message, details);
      case "UNAVAILABLE":
        return new CWSandboxUnavailableError(message, details);
      case "RESOURCE_EXHAUSTED":
        return new CWSandboxResourceExhaustedError(message, details);
      default:
        return new CWSandboxTransportError(message, details);
    }
  }

  return new CWSandboxTransportError(`${context.operation} failed.`, {
    ...context,
    cause: error,
    metadata: {},
    transport: "grpc",
  });
}

export function isGrpcUnavailable(error: unknown): boolean {
  if (error instanceof RpcError) {
    return error.code === "UNAVAILABLE";
  }
  if (error instanceof CWSandboxTransportError && error.transportCode === "UNAVAILABLE") {
    return true;
  }
  return error instanceof Error && error.cause !== error && isGrpcUnavailable(error.cause);
}

export function isRunnerShardRetiringError(error: unknown): boolean {
  if (error instanceof RpcError) {
    const parsed = parseStatusDetailsFromMetadata(error.meta);
    return (
      parsed?.domain === CWSANDBOX_ERROR_DOMAIN && parsed.reason === CWSANDBOX_RUNNER_SHARD_RETIRING
    );
  }
  if (
    error instanceof CWSandboxTransportError &&
    error.domain === CWSANDBOX_ERROR_DOMAIN &&
    error.reason === CWSANDBOX_RUNNER_SHARD_RETIRING
  ) {
    return true;
  }
  return error instanceof Error && error.cause !== error && isRunnerShardRetiringError(error.cause);
}

function grpcErrorOptions(
  error: RpcError,
  context: GrpcErrorContext,
): CWSandboxTransportErrorOptions {
  const parsed = parseStatusDetailsFromMetadata(error.meta);

  const domain = parsed?.domain === undefined || parsed.domain === "" ? undefined : parsed.domain;

  return {
    ...context,
    cause: error,
    metadata: parsed?.metadata ?? {},
    ...(domain === undefined ? {} : { domain }),
    ...(parsed?.reason === undefined ? {} : { reason: parsed.reason }),
    ...(parsed?.retryDelayMs === undefined ? {} : { retryDelayMs: parsed.retryDelayMs }),
    ...(parsed?.fieldViolations === undefined ? {} : { fieldViolations: parsed.fieldViolations }),
    transport: "grpc",
    transportCode: error.code,
  };
}
