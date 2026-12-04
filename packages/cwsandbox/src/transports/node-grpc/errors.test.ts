// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError } from "@protobuf-ts/runtime-rpc";
import { describe, expect, it } from "vitest";

import {
  CWSandboxAuthenticationError,
  CWSandboxError,
  CWSandboxEtagMismatchError,
  CWSandboxFileError,
  CWSandboxNameInUseError,
  CWSandboxNetworkConfigInUseError,
  CWSandboxVolumeInUseError,
  CWSandboxVolumeQuotaExceededError,
  CWSandboxNotFoundError,
  CWSandboxNotImplementedError,
  CWSandboxResourceExhaustedError,
  CWSandboxSnapshotBackendThrottledError,
  CWSandboxSnapshotBucketMismatchError,
  CWSandboxSnapshotBucketProvisioningError,
  CWSandboxSnapshotError,
  isSnapshotError,
  CWSandboxSnapshotQuotaExceededError,
  CWSandboxSnapshotSizeExceededError,
  CWSandboxSnapshotWaitTimeoutError,
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxUnavailableError,
} from "../../errors.js";
import {
  CWSANDBOX_BACKEND_UNAVAILABLE,
  CWSANDBOX_COMMAND_TIMEOUT,
  CWSANDBOX_DNS_EGRESS_UNAVAILABLE,
  CWSANDBOX_ETAG_MISMATCH,
  CWSANDBOX_NETWORK_CONFIG_IN_USE,
  CWSANDBOX_NETWORK_CONFIG_NOT_FOUND,
  CWSANDBOX_RUNNER_UNAVAILABLE,
  CWSANDBOX_ERROR_DOMAIN,
  CWSANDBOX_FILE_NOT_FOUND,
  CWSANDBOX_FILE_TOO_LARGE,
  CWSANDBOX_FSS_BACKEND_THROTTLED,
  CWSANDBOX_FSS_BUCKET_MISMATCH,
  CWSANDBOX_FSS_BUCKET_PROVISIONING,
  CWSANDBOX_FSS_INFLIGHT_LIMIT,
  CWSANDBOX_FSS_NOT_FOUND,
  CWSANDBOX_FSS_NOT_READY,
  CWSANDBOX_FSS_NOT_SUPPORTED,
  CWSANDBOX_FSS_QUOTA_EXCEEDED,
  CWSANDBOX_FSS_SIZE_EXCEEDED,
  CWSANDBOX_FSS_WAIT_TIMEOUT,
  CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE,
  CWSANDBOX_SANDBOX_NOT_FOUND,
  CWSANDBOX_VOLUME_BACKEND_NOT_FOUND,
  CWSANDBOX_VOLUME_IN_USE,
  CWSANDBOX_VOLUME_NOT_FOUND,
  CWSANDBOX_VOLUME_NOT_READY,
  CWSANDBOX_VOLUME_NOT_SNAPSHOTTABLE,
  CWSANDBOX_VOLUME_PLACEMENT_CONFLICT,
  CWSANDBOX_VOLUME_QUOTA_EXCEEDED,
  CWSANDBOX_VOLUME_RUNNER_INELIGIBLE,
  CWSANDBOX_VOLUME_RUNNER_UNAVAILABLE,
  CWSANDBOX_VOLUME_TYPE_NOT_SUPPORTED,
} from "../../internal/error-info.js";
import { mapGrpcError as mapGrpcErrorImpl, type GrpcErrorContext } from "./errors.js";
import { GrpcSandboxTransport } from "./grpc-transport.js";
import { statusDetailsMeta } from "./test/status-details.js";

function mapGrpcError(error: unknown, context: GrpcErrorContext): CWSandboxTransportError {
  const mapped = mapGrpcErrorImpl(error, context);
  expect(mapped).toBeInstanceOf(CWSandboxTransportError);
  return mapped as CWSandboxTransportError;
}

describe("mapGrpcError", () => {
  it.each(["UNAUTHENTICATED", "PERMISSION_DENIED"])("maps %s to authentication errors", (code) => {
    const cause = new RpcError("auth failed", code, { requestId: "req-123" });

    const error = mapGrpcError(cause, {
      operation: "Start sandbox",
    });

    expect(error).toBeInstanceOf(CWSandboxAuthenticationError);
    expect(error.code).toBe("authentication_error");
    expect(error.transport).toBe("grpc");
    expect(error.transportCode).toBe(code);
    expect(error.operation).toBe("Start sandbox");
    expect(error.metadata).toEqual({});
    expect(error.cause).toBe(cause);
  });

  it("maps NOT_FOUND to not found errors with sandbox context", () => {
    const cause = new RpcError("not found", "NOT_FOUND");

    const error = mapGrpcError(cause, {
      operation: "Get sandbox",
      sandboxId: "sandbox-123",
    });

    expect(error).toBeInstanceOf(CWSandboxNotFoundError);
    expect(error.code).toBe("not_found");
    expect(error.sandboxId).toBe("sandbox-123");
    expect(error.transportCode).toBe("NOT_FOUND");
    expect(error.metadata).toEqual({});
  });

  it("maps DEADLINE_EXCEEDED to timeout errors", () => {
    const cause = new RpcError("deadline", "DEADLINE_EXCEEDED");

    const error = mapGrpcError(cause, {
      operation: "Exec command",
      sandboxId: "sandbox-123",
    });

    expect(error).toBeInstanceOf(CWSandboxTimeoutError);
    expect(error.code).toBe("timeout_error");
    expect(error.operation).toBe("Exec command");
    expect(error.sandboxId).toBe("sandbox-123");
  });

  it("maps UNAVAILABLE to unavailable errors", () => {
    const error = mapGrpcError(new RpcError("unavailable", "UNAVAILABLE"), {
      operation: "Start sandbox",
    });

    expect(error).toBeInstanceOf(CWSandboxUnavailableError);
    expect(error.code).toBe("unavailable");
  });

  it("maps RESOURCE_EXHAUSTED to resource exhausted errors", () => {
    const error = mapGrpcError(new RpcError("exhausted", "RESOURCE_EXHAUSTED"), {
      operation: "Start sandbox",
    });

    expect(error).toBeInstanceOf(CWSandboxResourceExhaustedError);
    expect(error.code).toBe("resource_exhausted");
  });

  it("maps unknown RPC codes to generic transport errors", () => {
    const error = mapGrpcError(new RpcError("unknown", "UNKNOWN"), {
      operation: "Stop sandbox",
      sandboxId: "sandbox-123",
    });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error.code).toBe("transport_error");
    expect(error.transportCode).toBe("UNKNOWN");
  });

  it("maps unknown thrown values to generic transport errors with cause", () => {
    const cause = new Error("boom");

    const error = mapGrpcError(cause, {
      operation: "Start sandbox",
    });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error.code).toBe("transport_error");
    expect(error.operation).toBe("Start sandbox");
    expect(error.transport).toBe("grpc");
    expect(error.cause).toBe(cause);
    expect(error.metadata).toEqual({});
  });

  it("maps trusted CWSANDBOX_SANDBOX_NOT_FOUND to not-found even for INTERNAL", () => {
    const cause = new RpcError(
      "gone",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_SANDBOX_NOT_FOUND }],
      }),
    );

    const error = mapGrpcError(cause, {
      operation: "Stop sandbox",
      sandboxId: "sandbox-123",
    });

    expect(error).toBeInstanceOf(CWSandboxNotFoundError);
    expect(error.reason).toBe(CWSANDBOX_SANDBOX_NOT_FOUND);
    expect(error.domain).toBe(CWSANDBOX_ERROR_DOMAIN);
    expect(error.cause).toBe(cause);
  });

  it("maps trusted unavailable reasons to unavailable with retryDelayMs", () => {
    const cause = new RpcError(
      "down",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_BACKEND_UNAVAILABLE }],
        retryInfos: [{ retrySeconds: 2 }],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Get sandbox" });

    expect(error).toBeInstanceOf(CWSandboxUnavailableError);
    expect(error.reason).toBe(CWSANDBOX_BACKEND_UNAVAILABLE);
    expect(error.retryDelayMs).toBe(2000);
  });

  it("maps trusted file reasons to CWSandboxFileError", () => {
    const cause = new RpcError(
      "too large",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [
          {
            reason: CWSANDBOX_FILE_TOO_LARGE,
            metadata: { filepath: "/tmp/x" },
          },
        ],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Read file" });

    expect(error).toBeInstanceOf(CWSandboxFileError);
    expect(error).not.toBeInstanceOf(CWSandboxNotFoundError);
    expect(error.reason).toBe(CWSANDBOX_FILE_TOO_LARGE);
    expect(error.metadata).toEqual({ filepath: "/tmp/x" });
    expect((error as CWSandboxFileError).filepath).toBe("/tmp/x");
  });

  it("prefers caller filepath over ErrorInfo metadata for FileError", () => {
    const cause = new RpcError(
      "missing",
      "NOT_FOUND",
      statusDetailsMeta({
        errorInfos: [
          {
            reason: CWSANDBOX_FILE_NOT_FOUND,
            metadata: { filepath: "/server/path" },
          },
        ],
      }),
    );

    const error = mapGrpcError(cause, {
      filepath: "/caller/path",
      operation: "Read file",
    });

    expect(error).toBeInstanceOf(CWSandboxFileError);
    expect(error.reason).toBe(CWSANDBOX_FILE_NOT_FOUND);
    expect((error as CWSandboxFileError).filepath).toBe("/caller/path");
  });

  it("does not remap reasons under an untrusted domain", () => {
    const cause = new RpcError(
      "spoof",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [
          {
            domain: "evil.example.com",
            reason: CWSANDBOX_SANDBOX_NOT_FOUND,
          },
        ],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Stop sandbox" });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).not.toBeInstanceOf(CWSandboxNotFoundError);
    expect(error.reason).toBe(CWSANDBOX_SANDBOX_NOT_FOUND);
    expect(error.domain).toBe("evil.example.com");
  });

  it("maps trusted CWSANDBOX_COMMAND_TIMEOUT to timeout errors", () => {
    const cause = new RpcError(
      "command timed out",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_COMMAND_TIMEOUT }],
      }),
    );

    const error = mapGrpcError(cause, {
      operation: "Exec command",
      sandboxId: "sandbox-123",
    });

    expect(error).toBeInstanceOf(CWSandboxTimeoutError);
    expect(error.reason).toBe(CWSANDBOX_COMMAND_TIMEOUT);
    expect(error.domain).toBe(CWSANDBOX_ERROR_DOMAIN);
  });

  it("does not remap CWSANDBOX_COMMAND_TIMEOUT under an untrusted domain", () => {
    const cause = new RpcError(
      "spoof",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [
          {
            domain: "evil.example.com",
            reason: CWSANDBOX_COMMAND_TIMEOUT,
          },
        ],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Exec command" });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).not.toBeInstanceOf(CWSandboxTimeoutError);
    expect(error.reason).toBe(CWSANDBOX_COMMAND_TIMEOUT);
    expect(error.domain).toBe("evil.example.com");
  });

  it("maps trusted CWSANDBOX_FSS_NOT_FOUND to not-found", () => {
    const cause = new RpcError(
      "gone",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_FSS_NOT_FOUND }],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Delete file-system snapshot" });

    expect(error).toBeInstanceOf(CWSandboxNotFoundError);
    expect(error.reason).toBe(CWSANDBOX_FSS_NOT_FOUND);
  });

  it("maps trusted CWSANDBOX_FSS_NOT_SUPPORTED to not-implemented", () => {
    const cause = new RpcError(
      "disabled",
      "FAILED_PRECONDITION",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_FSS_NOT_SUPPORTED }],
      }),
    );

    const error = mapGrpcErrorImpl(cause, { operation: "Create file-system snapshot" });

    expect(error).toBeInstanceOf(CWSandboxNotImplementedError);
    expect(error).not.toBeInstanceOf(CWSandboxTransportError);
    expect(error).toBeInstanceOf(CWSandboxError);
    expect((error as CWSandboxNotImplementedError).reason).toBe(CWSANDBOX_FSS_NOT_SUPPORTED);
    expect((error as CWSandboxNotImplementedError).domain).toBe(CWSANDBOX_ERROR_DOMAIN);
  });

  it("maps trusted CWSANDBOX_FSS_NOT_READY to a terminal transport error", () => {
    const cause = new RpcError(
      "creating",
      "FAILED_PRECONDITION",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_FSS_NOT_READY }],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Delete file-system snapshot" });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).not.toBeInstanceOf(CWSandboxNotFoundError);
    expect(error).not.toBeInstanceOf(CWSandboxUnavailableError);
    expect(error.reason).toBe(CWSANDBOX_FSS_NOT_READY);
  });

  it("maps trusted FSS throttle reasons by reason, not status code", () => {
    const cause = new RpcError(
      "throttled",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ reason: CWSANDBOX_FSS_BACKEND_THROTTLED }],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Create file-system snapshot" });

    expect(error).toBeInstanceOf(CWSandboxSnapshotBackendThrottledError);
    expect(error).toBeInstanceOf(CWSandboxUnavailableError);
    expect(error.reason).toBe(CWSANDBOX_FSS_BACKEND_THROTTLED);
  });

  it.each([CWSANDBOX_FSS_BACKEND_THROTTLED, CWSANDBOX_FSS_INFLIGHT_LIMIT])(
    "maps trusted %s on UNAVAILABLE to the throttled snapshot class",
    (reason) => {
      const cause = new RpcError(
        "throttled",
        "UNAVAILABLE",
        statusDetailsMeta({ errorInfos: [{ reason }], retryInfos: [{ retrySeconds: 2 }] }),
      );

      const error = mapGrpcError(cause, {
        fileSystemSnapshotId: "snap-123",
        operation: "Get file-system snapshot",
      });

      expect(error).toBeInstanceOf(CWSandboxSnapshotBackendThrottledError);
      expect(error).toBeInstanceOf(CWSandboxUnavailableError);
      expect(error).not.toBeInstanceOf(CWSandboxSnapshotError);
      expect(error.code).toBe("unavailable");
      expect(error.reason).toBe(reason);
      expect(error.retryDelayMs).toBe(2_000);
      expect((error as CWSandboxSnapshotBackendThrottledError).fileSystemSnapshotId).toBe(
        "snap-123",
      );
    },
  );

  it.each([CWSANDBOX_FSS_BACKEND_THROTTLED, CWSANDBOX_FSS_INFLIGHT_LIMIT])(
    "does not map %s under an untrusted domain to the throttled class",
    (reason) => {
      const cause = new RpcError(
        "spoof",
        "UNAVAILABLE",
        statusDetailsMeta({ errorInfos: [{ domain: "evil.example.com", reason }] }),
      );

      const error = mapGrpcError(cause, { operation: "Create file-system snapshot" });

      expect(error).toBeInstanceOf(CWSandboxUnavailableError);
      expect(error).not.toBeInstanceOf(CWSandboxSnapshotBackendThrottledError);
    },
  );

  it("maps trusted CWSANDBOX_FSS_WAIT_TIMEOUT to the wait-timeout snapshot class", () => {
    const cause = new RpcError(
      "wait expired",
      "DEADLINE_EXCEEDED",
      statusDetailsMeta({ errorInfos: [{ reason: CWSANDBOX_FSS_WAIT_TIMEOUT }] }),
    );

    const error = mapGrpcError(cause, {
      fileSystemSnapshotId: "snap-123",
      operation: "Get file-system snapshot",
    });

    expect(error).toBeInstanceOf(CWSandboxSnapshotWaitTimeoutError);
    expect(error).toBeInstanceOf(CWSandboxTimeoutError);
    expect(error.code).toBe("timeout_error");
    expect((error as CWSandboxSnapshotWaitTimeoutError).fileSystemSnapshotId).toBe("snap-123");
  });

  it.each([
    { reason: CWSANDBOX_FSS_SIZE_EXCEEDED, ErrorClass: CWSandboxSnapshotSizeExceededError },
    { reason: CWSANDBOX_FSS_QUOTA_EXCEEDED, ErrorClass: CWSandboxSnapshotQuotaExceededError },
    { reason: CWSANDBOX_FSS_BUCKET_MISMATCH, ErrorClass: CWSandboxSnapshotBucketMismatchError },
    {
      reason: CWSANDBOX_FSS_BUCKET_PROVISIONING,
      ErrorClass: CWSandboxSnapshotBucketProvisioningError,
    },
  ] as const)("carries the context snapshot ID on $reason", ({ reason, ErrorClass }) => {
    const cause = new RpcError(
      "refused",
      "FAILED_PRECONDITION",
      statusDetailsMeta({ errorInfos: [{ reason }] }),
    );

    const error = mapGrpcError(cause, {
      fileSystemSnapshotId: "snap-123",
      operation: "Delete file-system snapshot",
    });

    expect(error).toBeInstanceOf(ErrorClass);
    expect((error as InstanceType<typeof ErrorClass>).fileSystemSnapshotId).toBe("snap-123");
  });

  it.each([
    { reason: CWSANDBOX_FSS_NOT_FOUND, ErrorClass: CWSandboxNotFoundError },
    { reason: CWSANDBOX_FSS_NOT_READY, ErrorClass: CWSandboxTransportError },
    { reason: CWSANDBOX_FSS_NOT_SUPPORTED, ErrorClass: CWSandboxNotImplementedError },
  ] as const)("keeps the context snapshot ID on $reason", ({ reason, ErrorClass }) => {
    const cause = new RpcError(
      "refused",
      "FAILED_PRECONDITION",
      statusDetailsMeta({ errorInfos: [{ reason }] }),
    );

    const error = mapGrpcErrorImpl(cause, {
      fileSystemSnapshotId: "snap-123",
      operation: "Get file-system snapshot",
    });

    expect(error).toBeInstanceOf(ErrorClass);
    expect((error as InstanceType<typeof ErrorClass>).fileSystemSnapshotId).toBe("snap-123");
  });

  it.each([
    {
      reason: CWSANDBOX_FSS_SIZE_EXCEEDED,
      code: "INVALID_ARGUMENT",
      ErrorClass: CWSandboxSnapshotSizeExceededError,
    },
    {
      reason: CWSANDBOX_FSS_QUOTA_EXCEEDED,
      code: "FAILED_PRECONDITION",
      ErrorClass: CWSandboxSnapshotQuotaExceededError,
    },
    {
      reason: CWSANDBOX_FSS_BUCKET_MISMATCH,
      code: "FAILED_PRECONDITION",
      ErrorClass: CWSandboxSnapshotBucketMismatchError,
    },
  ] as const)(
    "maps trusted $reason on $code to the dedicated snapshot class",
    ({ reason, code, ErrorClass }) => {
      const cause = new RpcError(
        "refused",
        code,
        statusDetailsMeta({
          errorInfos: [{ reason }],
        }),
      );

      const error = mapGrpcError(cause, { operation: "Create file-system snapshot" });

      expect(error).toBeInstanceOf(ErrorClass);
      expect(error).toBeInstanceOf(CWSandboxTransportError);
      expect(error).not.toBeInstanceOf(CWSandboxResourceExhaustedError);
      expect(error.code).toBe("transport_error");
      expect(error.reason).toBe(reason);
      expect(error.domain).toBe(CWSANDBOX_ERROR_DOMAIN);
    },
  );

  it.each([
    {
      reason: CWSANDBOX_NETWORK_CONFIG_NOT_FOUND,
      code: "NOT_FOUND",
      ErrorClass: CWSandboxNotFoundError,
    },
    {
      reason: CWSANDBOX_NETWORK_CONFIG_IN_USE,
      code: "FAILED_PRECONDITION",
      ErrorClass: CWSandboxNetworkConfigInUseError,
    },
    { reason: CWSANDBOX_ETAG_MISMATCH, code: "ABORTED", ErrorClass: CWSandboxEtagMismatchError },
    {
      reason: CWSANDBOX_DNS_EGRESS_UNAVAILABLE,
      code: "UNAVAILABLE",
      ErrorClass: CWSandboxUnavailableError,
    },
    {
      reason: CWSANDBOX_RUNNER_UNAVAILABLE,
      code: "UNAVAILABLE",
      ErrorClass: CWSandboxUnavailableError,
    },
  ] as const)("maps trusted network config $reason on $code", ({ reason, code, ErrorClass }) => {
    const cause = new RpcError("refused", code, statusDetailsMeta({ errorInfos: [{ reason }] }));

    const error = mapGrpcError(cause, { operation: "Update network config" });

    expect(error).toBeInstanceOf(ErrorClass);
    expect(error.reason).toBe(reason);
  });

  it.each([
    { reason: CWSANDBOX_VOLUME_NOT_FOUND, code: "NOT_FOUND", ErrorClass: CWSandboxNotFoundError },
    {
      reason: CWSANDBOX_VOLUME_IN_USE,
      code: "FAILED_PRECONDITION",
      ErrorClass: CWSandboxVolumeInUseError,
    },
    {
      reason: CWSANDBOX_VOLUME_QUOTA_EXCEEDED,
      code: "FAILED_PRECONDITION",
      ErrorClass: CWSandboxVolumeQuotaExceededError,
    },
    {
      reason: CWSANDBOX_VOLUME_RUNNER_UNAVAILABLE,
      code: "UNAVAILABLE",
      ErrorClass: CWSandboxUnavailableError,
    },
  ] as const)("maps trusted volume $reason on $code", ({ reason, code, ErrorClass }) => {
    const cause = new RpcError("refused", code, statusDetailsMeta({ errorInfos: [{ reason }] }));

    const error = mapGrpcError(cause, { operation: "Delete volume" });

    expect(error).toBeInstanceOf(ErrorClass);
    expect(error.reason).toBe(reason);
  });

  it.each([
    CWSANDBOX_VOLUME_NOT_READY,
    CWSANDBOX_VOLUME_PLACEMENT_CONFLICT,
    CWSANDBOX_VOLUME_TYPE_NOT_SUPPORTED,
    CWSANDBOX_VOLUME_NOT_SNAPSHOTTABLE,
    CWSANDBOX_VOLUME_RUNNER_INELIGIBLE,
    CWSANDBOX_VOLUME_BACKEND_NOT_FOUND,
  ])("keeps terminal volume reason %s on a plain transport error", (reason) => {
    const cause = new RpcError(
      "refused",
      "FAILED_PRECONDITION",
      statusDetailsMeta({ errorInfos: [{ reason }] }),
    );

    const error = mapGrpcError(cause, { operation: "Create sandbox" });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).not.toBeInstanceOf(CWSandboxUnavailableError);
    expect(error.reason).toBe(reason);
    expect(error.domain).toBe(CWSANDBOX_ERROR_DOMAIN);
  });

  it("does not remap volume reasons under an untrusted domain", () => {
    const cause = new RpcError(
      "spoof",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ domain: "example.com", reason: CWSANDBOX_VOLUME_IN_USE }],
      }),
    );

    expect(mapGrpcError(cause, { operation: "Delete volume" })).not.toBeInstanceOf(
      CWSandboxVolumeInUseError,
    );
  });

  it("maps a trusted display name conflict to CWSandboxNameInUseError", () => {
    const reason = CWSANDBOX_SANDBOX_DISPLAY_NAME_IN_USE;
    const trusted = new RpcError(
      "display_name is already in use by an active sandbox",
      "ALREADY_EXISTS",
      statusDetailsMeta({ errorInfos: [{ reason }] }),
    );
    const spoofed = new RpcError(
      "spoof",
      "ALREADY_EXISTS",
      statusDetailsMeta({ errorInfos: [{ domain: "example.com", reason }] }),
    );

    const error = mapGrpcError(trusted, { operation: "Create sandbox" });

    expect(error).toBeInstanceOf(CWSandboxNameInUseError);
    expect(error.name).toBe("CWSandboxNameInUseError");
    expect(error.reason).toBe(reason);
    expect(error.transportCode).toBe("ALREADY_EXISTS");
    expect(mapGrpcError(spoofed, { operation: "Create sandbox" })).not.toBeInstanceOf(
      CWSandboxNameInUseError,
    );
  });

  it.each([CWSANDBOX_NETWORK_CONFIG_IN_USE, CWSANDBOX_ETAG_MISMATCH])(
    "does not remap network config %s under an untrusted domain",
    (reason) => {
      const cause = new RpcError(
        "spoof",
        "INTERNAL",
        statusDetailsMeta({ errorInfos: [{ domain: "example.com", reason }] }),
      );

      const error = mapGrpcError(cause, { operation: "Update network config" });

      expect(error).not.toBeInstanceOf(CWSandboxNetworkConfigInUseError);
      expect(error).not.toBeInstanceOf(CWSandboxEtagMismatchError);
    },
  );

  it.each([
    CWSANDBOX_FSS_SIZE_EXCEEDED,
    CWSANDBOX_FSS_QUOTA_EXCEEDED,
    CWSANDBOX_FSS_BUCKET_MISMATCH,
  ])("does not remap %s under an untrusted domain", (reason) => {
    const cause = new RpcError(
      "spoof",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [
          {
            domain: "evil.example.com",
            reason,
          },
        ],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Create file-system snapshot" });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).not.toBeInstanceOf(CWSandboxSnapshotSizeExceededError);
    expect(error).not.toBeInstanceOf(CWSandboxSnapshotQuotaExceededError);
    expect(error).not.toBeInstanceOf(CWSandboxSnapshotBucketMismatchError);
    expect(error.reason).toBe(reason);
    expect(error.domain).toBe("evil.example.com");
  });

  it("does not remap an unknown trusted FSS reason", () => {
    const cause = new RpcError(
      "internal",
      "INTERNAL",
      statusDetailsMeta({
        errorInfos: [{ reason: "CWSANDBOX_FSS_RESTORE_FAILED" }],
      }),
    );

    const error = mapGrpcError(cause, { operation: "Create file-system snapshot" });

    expect(error).toBeInstanceOf(CWSandboxTransportError);
    expect(error).not.toBeInstanceOf(CWSandboxSnapshotSizeExceededError);
    expect(error).not.toBeInstanceOf(CWSandboxSnapshotQuotaExceededError);
    expect(error).not.toBeInstanceOf(CWSandboxSnapshotBucketMismatchError);
    expect(error.reason).toBe("CWSANDBOX_FSS_RESTORE_FAILED");
  });
});

describe("snapshot failure classification", () => {
  it("keeps provisioning errors catchable as unavailable", () => {
    const error = mapGrpcError(
      new RpcError(
        "provisioning",
        "UNAVAILABLE",
        statusDetailsMeta({
          errorInfos: [{ reason: "CWSANDBOX_FSS_BUCKET_PROVISIONING" }],
          retryInfos: [{ retrySeconds: 5 }],
        }),
      ),
      { operation: "Create file-system snapshot" },
    );
    expect(error).toBeInstanceOf(CWSandboxSnapshotBucketProvisioningError);
    expect(error).toBeInstanceOf(CWSandboxUnavailableError);
    expect(error.retryDelayMs).toBe(5_000);
    expect(isSnapshotError(error)).toBe(true);
  });
  it.each([
    "CWSANDBOX_FSS_BACKEND_THROTTLED",
    "CWSANDBOX_FSS_WAIT_TIMEOUT",
    "CWSANDBOX_FSS_NOT_FOUND",
    "CWSANDBOX_FSS_NOT_SUPPORTED",
  ])("classifies trusted %s without replacing its existing class", (reason) => {
    const error = mapGrpcErrorImpl(
      new RpcError("snapshot error", "UNKNOWN", statusDetailsMeta({ errorInfos: [{ reason }] })),
      { operation: "snapshot" },
    );
    expect(isSnapshotError(error)).toBe(true);
  });
  it("rejects foreign domains and generic transport errors", () => {
    const error = mapGrpcError(
      new RpcError(
        "untrusted",
        "UNAVAILABLE",
        statusDetailsMeta({
          errorInfos: [
            { reason: "CWSANDBOX_FSS_BUCKET_PROVISIONING", domain: "untrusted.example" },
          ],
        }),
      ),
      { operation: "snapshot" },
    );
    expect(isSnapshotError(error)).toBe(false);
    expect(isSnapshotError(new CWSandboxUnavailableError("network"))).toBe(false);
    expect(isSnapshotError(new CWSandboxSnapshotError("archive failed"))).toBe(true);
  });
});

describe("GrpcSandboxTransport snapshot error context", () => {
  type Unary = () => { response: Promise<unknown> };

  function transportWith(client: Record<string, Unary>): GrpcSandboxTransport {
    const transport = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    Object.defineProperty(transport, "client", { value: client });
    return transport;
  }

  function rejecting(reason: string): Unary {
    return () => ({
      response: Promise.reject(
        new RpcError(
          "refused",
          "FAILED_PRECONDITION",
          statusDetailsMeta({ errorInfos: [{ reason }] }),
        ),
      ),
    });
  }

  async function caught(promise: Promise<unknown>): Promise<unknown> {
    return promise.then(
      () => {
        throw new Error("expected a rejection");
      },
      (error: unknown) => error,
    );
  }

  it("sets fileSystemSnapshotId from the get and delete request", async () => {
    const transport = transportWith({
      getFileSystemSnapshot: rejecting(CWSANDBOX_FSS_BUCKET_MISMATCH),
      deleteFileSystemSnapshot: rejecting(CWSANDBOX_FSS_BUCKET_MISMATCH),
    });

    for (const error of [
      await caught(transport.getFileSystemSnapshot({ snapshotId: "snap-get" })),
      await caught(transport.deleteFileSystemSnapshot({ snapshotId: "snap-get" })),
    ]) {
      expect(error).toBeInstanceOf(CWSandboxSnapshotBucketMismatchError);
      expect((error as CWSandboxSnapshotBucketMismatchError).fileSystemSnapshotId).toBe("snap-get");
    }
  });

  it("sets fileSystemSnapshotId from the restore ID on create", async () => {
    const transport = transportWith({
      createSandbox: rejecting(CWSANDBOX_FSS_BUCKET_MISMATCH),
      createSandboxFromTemplate: rejecting(CWSANDBOX_FSS_BUCKET_MISMATCH),
    });
    const fileSystemSnapshot = { mountPath: "/workspace", restoreFromSnapshotId: "snap-restore" };

    for (const error of [
      await caught(transport.start({ command: ["sleep", "60"], fileSystemSnapshot })),
      await caught(
        transport.startFromTemplate({ templateId: "template-test", fileSystemSnapshot }),
      ),
    ]) {
      expect(error).toBeInstanceOf(CWSandboxSnapshotBucketMismatchError);
      expect((error as CWSandboxSnapshotBucketMismatchError).fileSystemSnapshotId).toBe(
        "snap-restore",
      );
    }
  });

  it("keeps the snapshot ID on not-found and not-ready errors", async () => {
    const transport = transportWith({
      getFileSystemSnapshot: rejecting(CWSANDBOX_FSS_NOT_FOUND),
      createSandbox: rejecting(CWSANDBOX_FSS_NOT_READY),
    });

    const notFound = await caught(transport.getFileSystemSnapshot({ snapshotId: "snap-get" }));
    const notReady = await caught(
      transport.start({
        command: ["sleep", "60"],
        fileSystemSnapshot: { mountPath: "/workspace", restoreFromSnapshotId: "snap-restore" },
      }),
    );

    expect(notFound).toBeInstanceOf(CWSandboxNotFoundError);
    expect((notFound as CWSandboxNotFoundError).fileSystemSnapshotId).toBe("snap-get");
    expect(notReady).toBeInstanceOf(CWSandboxTransportError);
    expect((notReady as CWSandboxTransportError).fileSystemSnapshotId).toBe("snap-restore");
  });

  it("leaves fileSystemSnapshotId unset on create without a restore ID", async () => {
    const transport = transportWith({ createSandbox: rejecting(CWSANDBOX_FSS_SIZE_EXCEEDED) });

    const error = await caught(
      transport.start({
        command: ["sleep", "60"],
        fileSystemSnapshot: { mountPath: "/workspace" },
      }),
    );

    expect(error).toBeInstanceOf(CWSandboxSnapshotSizeExceededError);
    expect((error as CWSandboxSnapshotSizeExceededError).fileSystemSnapshotId).toBeUndefined();
  });
});
