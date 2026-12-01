// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { CWSandboxNotFoundError, CWSandboxTransportError } from "../errors.js";

/** Domain value used by the CoreWeave backend when emitting ErrorInfo. */
export const CWSANDBOX_ERROR_DOMAIN = "cwsandbox.com";

// File operation reasons
export const CWSANDBOX_FILE_NOT_FOUND = "CWSANDBOX_FILE_NOT_FOUND";
export const CWSANDBOX_FILE_IS_DIRECTORY = "CWSANDBOX_FILE_IS_DIRECTORY";
export const CWSANDBOX_FILE_IO_FAILED = "CWSANDBOX_FILE_IO_FAILED";
export const CWSANDBOX_FILE_PERMISSION_DENIED = "CWSANDBOX_FILE_PERMISSION_DENIED";
/** Size-policy refusal for unary file ops; prefer StreamExec / streaming APIs. */
export const CWSANDBOX_FILE_TOO_LARGE = "CWSANDBOX_FILE_TOO_LARGE";
export const CWSANDBOX_FILE_TRUNCATED = "CWSANDBOX_FILE_TRUNCATED";

/**
 * Terminal `ExecStreamError.code` when the consumer falls behind. This is a
 * streaming-channel code, not an AIP-193 ErrorInfo `reason`.
 */
export const STREAM_BACKPRESSURE = "STREAM_BACKPRESSURE";

/**
 * Terminal `ExecStreamError.code` when the command finished but some output
 * was lost in transit. Streaming-channel code, not an AIP-193 `reason`.
 */
export const STREAM_TRUNCATED = "STREAM_TRUNCATED";

export const FILE_ERROR_REASONS: ReadonlySet<string> = new Set([
  CWSANDBOX_FILE_NOT_FOUND,
  CWSANDBOX_FILE_IS_DIRECTORY,
  CWSANDBOX_FILE_IO_FAILED,
  CWSANDBOX_FILE_PERMISSION_DENIED,
  CWSANDBOX_FILE_TOO_LARGE,
  CWSANDBOX_FILE_TRUNCATED,
]);

// Not-found reasons per context
export const CWSANDBOX_SANDBOX_NOT_FOUND = "CWSANDBOX_SANDBOX_NOT_FOUND";
export const CWSANDBOX_RUNNER_NOT_FOUND = "CWSANDBOX_RUNNER_NOT_FOUND";

// Sandbox create reasons
export const CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE = "CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE";
export const CWSANDBOX_FSS_NOT_FOUND = "CWSANDBOX_FSS_NOT_FOUND";

// File-system snapshot reasons
export const CWSANDBOX_FSS_NOT_SUPPORTED = "CWSANDBOX_FSS_NOT_SUPPORTED";
export const CWSANDBOX_FSS_NOT_READY = "CWSANDBOX_FSS_NOT_READY";
export const CWSANDBOX_FSS_BACKEND_THROTTLED = "CWSANDBOX_FSS_BACKEND_THROTTLED";
export const CWSANDBOX_FSS_INFLIGHT_LIMIT = "CWSANDBOX_FSS_INFLIGHT_LIMIT";
export const CWSANDBOX_FSS_BUCKET_PROVISIONING = "CWSANDBOX_FSS_BUCKET_PROVISIONING";
export const CWSANDBOX_FSS_SIZE_EXCEEDED = "CWSANDBOX_FSS_SIZE_EXCEEDED";
export const CWSANDBOX_FSS_QUOTA_EXCEEDED = "CWSANDBOX_FSS_QUOTA_EXCEEDED";
export const CWSANDBOX_FSS_BUCKET_MISMATCH = "CWSANDBOX_FSS_BUCKET_MISMATCH";
export const CWSANDBOX_FSS_WAIT_TIMEOUT = "CWSANDBOX_FSS_WAIT_TIMEOUT";

// NetworkConfig reasons
export const CWSANDBOX_NETWORK_CONFIG_NOT_FOUND = "CWSANDBOX_NETWORK_CONFIG_NOT_FOUND";
export const CWSANDBOX_NETWORK_CONFIG_IN_USE = "CWSANDBOX_NETWORK_CONFIG_IN_USE";
export const CWSANDBOX_ETAG_MISMATCH = "CWSANDBOX_ETAG_MISMATCH";
/** HTTPS hostname egress is not ready on the runner; retryable. */
export const CWSANDBOX_DNS_EGRESS_UNAVAILABLE = "CWSANDBOX_DNS_EGRESS_UNAVAILABLE";

// Volume reasons
export const CWSANDBOX_VOLUME_NOT_FOUND = "CWSANDBOX_VOLUME_NOT_FOUND";
export const CWSANDBOX_VOLUME_NOT_READY = "CWSANDBOX_VOLUME_NOT_READY";
export const CWSANDBOX_VOLUME_PLACEMENT_CONFLICT = "CWSANDBOX_VOLUME_PLACEMENT_CONFLICT";
/** The runner that owns a PVC Volume is unreachable; retryable. */
export const CWSANDBOX_VOLUME_RUNNER_UNAVAILABLE = "CWSANDBOX_VOLUME_RUNNER_UNAVAILABLE";
export const CWSANDBOX_VOLUME_TYPE_NOT_SUPPORTED = "CWSANDBOX_VOLUME_TYPE_NOT_SUPPORTED";
export const CWSANDBOX_VOLUME_NOT_SNAPSHOTTABLE = "CWSANDBOX_VOLUME_NOT_SNAPSHOTTABLE";
export const CWSANDBOX_VOLUME_RUNNER_INELIGIBLE = "CWSANDBOX_VOLUME_RUNNER_INELIGIBLE";
export const CWSANDBOX_VOLUME_BACKEND_NOT_FOUND = "CWSANDBOX_VOLUME_BACKEND_NOT_FOUND";
export const CWSANDBOX_VOLUME_IN_USE = "CWSANDBOX_VOLUME_IN_USE";
export const CWSANDBOX_VOLUME_QUOTA_EXCEEDED = "CWSANDBOX_VOLUME_QUOTA_EXCEEDED";

// Request-shape reasons
/** Also a delete that asks for a snapshot of a missing or stopping sandbox. */
export const CWSANDBOX_INVALID_REQUEST = "CWSANDBOX_INVALID_REQUEST";

// Timeout reasons
export const CWSANDBOX_COMMAND_TIMEOUT = "CWSANDBOX_COMMAND_TIMEOUT";

// Unavailable reasons
export const CWSANDBOX_RUNNER_UNAVAILABLE = "CWSANDBOX_RUNNER_UNAVAILABLE";
export const CWSANDBOX_BACKEND_UNAVAILABLE = "CWSANDBOX_BACKEND_UNAVAILABLE";
export const CWSANDBOX_RUNNER_SHARD_RETIRING = "CWSANDBOX_RUNNER_SHARD_RETIRING";
/** The runner refused the request as overloaded (direct file calls, Create placement). */
export const CWSANDBOX_RUNNER_OVERLOADED = "CWSANDBOX_RUNNER_OVERLOADED";

export const UNAVAILABLE_REASONS: ReadonlySet<string> = new Set([
  CWSANDBOX_RUNNER_UNAVAILABLE,
  CWSANDBOX_BACKEND_UNAVAILABLE,
  CWSANDBOX_RUNNER_SHARD_RETIRING,
  CWSANDBOX_DNS_EGRESS_UNAVAILABLE,
  CWSANDBOX_VOLUME_RUNNER_UNAVAILABLE,
  CWSANDBOX_FSS_BACKEND_THROTTLED,
  CWSANDBOX_FSS_INFLIGHT_LIMIT,
  CWSANDBOX_FSS_BUCKET_PROVISIONING,
]);

/**
 * Return true if `error` represents a sandbox not-found condition.
 *
 * Honors both the mapped `CWSandboxNotFoundError` class (gRPC NOT_FOUND or a
 * trusted AIP-193 sandbox-not-found reason) and a trusted reason on any
 * transport error when domain gating matches.
 */
export function isSandboxNotFound(
  error: unknown,
  reason: string = CWSANDBOX_SANDBOX_NOT_FOUND,
): boolean {
  if (error instanceof CWSandboxNotFoundError) {
    return true;
  }

  if (!(error instanceof CWSandboxTransportError)) {
    return false;
  }

  return error.domain === CWSANDBOX_ERROR_DOMAIN && error.reason === reason;
}

/** A mapped transport error with the trusted runner-overloaded reason. */
export function isRunnerOverloadedError(error: unknown): boolean {
  return (
    error instanceof CWSandboxTransportError &&
    error.domain === CWSANDBOX_ERROR_DOMAIN &&
    error.reason === CWSANDBOX_RUNNER_OVERLOADED
  );
}
