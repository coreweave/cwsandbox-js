// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { randomUUID } from "node:crypto";

import { DEFAULT_SNAPSHOT_TIMEOUT_MS, SNAPSHOT_OBSERVATION_SLACK_MS } from "../defaults.js";
import {
  type CWSandboxError,
  CWSandboxTimeoutError,
  CWSandboxSnapshotFailedError,
  CWSandboxSnapshotWaitTimeoutError,
  CWSandboxValidationError,
} from "../errors.js";
import { CWSANDBOX_ERROR_DOMAIN, CWSANDBOX_FSS_WAIT_TIMEOUT } from "../internal/error-info.js";
import {
  DEFAULT_MAX_POLL_INTERVAL_MS,
  DEFAULT_POLL_BACKOFF_FACTOR,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_POLL_RETRY_BUDGET_MS,
  DEFAULT_POLL_RPC_TIMEOUT_MS,
  retryTransientRpc,
  sleep as defaultSleep,
  throwIfAborted,
} from "../internal/retry-transient-rpc.js";
import { validateSnapshotOptions } from "../internal/validation/index.js";
import type {
  FileSystemSnapshotResult,
  GetSandboxResult,
  SnapshotOptions,
} from "../public/sandbox.js";
import type { SandboxTransport } from "../transport.js";
import type { SandboxRuntime } from "./context.js";
import { waitForSandbox } from "./wait.js";

const SNAPSHOT_OPERATION = "Create file-system snapshot";
const GET_SNAPSHOT_OPERATION = "Get file-system snapshot";

export interface CaptureFileSystemSnapshotOptions extends SnapshotOptions {
  /**
   * Initial happy-path poll interval in ms. Defaults to Python-parity 200ms and
   * backs off toward 2s. Test-only escape hatch — not part of public RequestOptions.
   */
  readonly initialIntervalMs?: number;
  /**
   * Test-only clock. Defaults to `Date.now`. Used for snapshot deadlines and retry budget.
   */
  readonly now?: () => number;
  /**
   * Test-only RNG in `[0, 1)` for retry jitter. Defaults to `Math.random`.
   */
  readonly random?: () => number;
  /**
   * Test-only sleep. Defaults to abort-aware `setTimeout` sleep.
   */
  readonly sleep?: (timeoutMs: number, signal: AbortSignal | undefined) => Promise<void>;
  /** Forwarded to the readiness wait; see `WaitForSandboxOptions`. */
  readonly startupPollStartedAt?: number;
}

interface GetFileSystemSnapshotRecordOptions {
  readonly deadline?: number;
  readonly nonRetryable?: readonly (new (...args: never[]) => CWSandboxError)[];
  readonly now?: () => number;
  readonly random?: () => number;
  // rpcTimeoutMs: fixed unary RPC (inspect). If omitted, attempt.timeoutMs (poll, 15s).
  // Call sites do not pass rpcTimeoutMs and deadline together.
  readonly rpcTimeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly sleep?: (timeoutMs: number, signal: AbortSignal | undefined) => Promise<void>;
}

/**
 * Capture is wait-until-running, Create, then READY/FAILED poll.
 * Get is shared; list stays in snapshot-inspect.ts.
 */
export async function getFileSystemSnapshotRecord(
  transport: SandboxTransport,
  snapshotId: string,
  options: GetFileSystemSnapshotRecordOptions = {},
): Promise<FileSystemSnapshotResult> {
  return retryTransientRpc(
    async ({ timeoutMs: attemptTimeoutMs }) =>
      transport.getFileSystemSnapshot({
        snapshotId,
        timeoutMs: options.rpcTimeoutMs === undefined ? attemptTimeoutMs : options.rpcTimeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
    {
      budgetMs: DEFAULT_POLL_RETRY_BUDGET_MS,
      operation: GET_SNAPSHOT_OPERATION,
      ...(options.deadline === undefined ? {} : { deadline: options.deadline }),
      ...(options.nonRetryable === undefined ? {} : { nonRetryable: options.nonRetryable }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.random === undefined ? {} : { random: options.random }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    },
  );
}

export async function captureFileSystemSnapshot(
  runtime: SandboxRuntime,
  options: CaptureFileSystemSnapshotOptions = {},
  onStatus?: (metadata: GetSandboxResult) => void,
): Promise<FileSystemSnapshotResult> {
  validateSnapshotOptions(options);
  rejectMultipleScratchVolumes(runtime.scratchVolumeNames);

  const now = options.now ?? Date.now;
  const sleepFn = options.sleep ?? defaultSleep;

  await waitForSandbox(
    runtime,
    {
      ...(options.initialIntervalMs === undefined
        ? {}
        : { initialIntervalMs: options.initialIntervalMs }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.random === undefined ? {} : { random: options.random }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      ...(options.startupPollStartedAt === undefined
        ? {}
        : { startupPollStartedAt: options.startupPollStartedAt }),
    },
    onStatus,
  );

  const deadline =
    now() + (options.timeoutMs ?? DEFAULT_SNAPSHOT_TIMEOUT_MS) + SNAPSHOT_OBSERVATION_SLACK_MS;
  const requestId = options.requestId ?? randomUUID();
  const created = await createSnapshot(runtime, requestId, options, now, deadline);
  return waitForSnapshotReady(runtime, created.snapshotId, options, now, sleepFn, deadline);
}

/**
 * Wait for a snapshot that already exists, such as one a snapshot stop
 * started, with the same budget and errors as `snapshot()`'s wait.
 */
export async function waitForExistingSnapshot(
  runtime: SandboxRuntime,
  snapshotId: string,
): Promise<FileSystemSnapshotResult> {
  const deadline = Date.now() + DEFAULT_SNAPSHOT_TIMEOUT_MS + SNAPSHOT_OBSERVATION_SLACK_MS;
  return waitForSnapshotReady(runtime, snapshotId, {}, Date.now, defaultSleep, deadline);
}

async function createSnapshot(
  runtime: SandboxRuntime,
  requestId: string,
  options: CaptureFileSystemSnapshotOptions,
  now: () => number,
  deadline: number,
): Promise<FileSystemSnapshotResult> {
  if (now() >= deadline) {
    throwSnapshotTimeout(runtime.sandboxId);
  }

  try {
    return await retryTransientRpc(
      async ({ timeoutMs }) =>
        runtime.transport.createFileSystemSnapshot({
          requestId,
          ...(options.scope === undefined ? {} : { scope: options.scope }),
          sandboxId: runtime.sandboxId,
          timeoutMs:
            options.retryBudgetMs === 0
              ? Math.min(DEFAULT_POLL_RPC_TIMEOUT_MS, deadline - now())
              : timeoutMs,
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        }),
      {
        budgetMs: options.retryBudgetMs ?? DEFAULT_POLL_RETRY_BUDGET_MS,
        deadline,
        nonRetryable: [CWSandboxTimeoutError],
        operation: SNAPSHOT_OPERATION,
        now,
        ...(options.random === undefined ? {} : { random: options.random }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      },
    );
  } catch (error) {
    if (now() >= deadline) {
      throwSnapshotTimeout(runtime.sandboxId);
    }
    throw error;
  }
}

async function waitForSnapshotReady(
  runtime: SandboxRuntime,
  snapshotId: string,
  options: CaptureFileSystemSnapshotOptions,
  now: () => number,
  sleepFn: NonNullable<CaptureFileSystemSnapshotOptions["sleep"]>,
  deadline: number,
): Promise<FileSystemSnapshotResult> {
  let intervalMs = options.initialIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;

  while (true) {
    throwIfAborted(options.signal);

    const record = await getRecordWithReadyWaitDeadline(
      runtime,
      snapshotId,
      options,
      now,
      deadline,
    );
    if (record.state === "ready") {
      return record;
    }
    if (record.state === "failed") {
      const reason = record.stateReason === undefined ? "" : `: ${record.stateReason}`;
      throw new CWSandboxSnapshotFailedError(
        `File-system snapshot '${snapshotId}' failed${reason}.`,
        {
          fileSystemSnapshotId: snapshotId,
          operation: SNAPSHOT_OPERATION,
          sandboxId: runtime.sandboxId,
          ...(record.stateReason === undefined ? {} : { reason: record.stateReason }),
        },
      );
    }

    const remainingMs = deadline - now();
    if (remainingMs <= 0) {
      throwSnapshotTimeout(runtime.sandboxId, snapshotId);
    }

    await sleepFn(Math.min(intervalMs, remainingMs), options.signal);
    intervalMs = Math.min(intervalMs * DEFAULT_POLL_BACKOFF_FACTOR, DEFAULT_MAX_POLL_INTERVAL_MS);
  }
}

async function getRecordWithReadyWaitDeadline(
  runtime: SandboxRuntime,
  snapshotId: string,
  options: CaptureFileSystemSnapshotOptions,
  now: () => number,
  deadline: number,
): Promise<FileSystemSnapshotResult> {
  if (now() >= deadline) {
    throwSnapshotTimeout(runtime.sandboxId, snapshotId);
  }

  try {
    return await getFileSystemSnapshotRecord(runtime.transport, snapshotId, {
      deadline,
      now,
      ...(options.random === undefined ? {} : { random: options.random }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
    });
  } catch (error) {
    if (now() >= deadline) {
      throwSnapshotTimeout(runtime.sandboxId, snapshotId);
    }
    throw error;
  }
}

function throwSnapshotTimeout(sandboxId: string, snapshotId?: string): never {
  throw new CWSandboxSnapshotWaitTimeoutError(
    snapshotId === undefined
      ? `Timed out creating a file-system snapshot for sandbox '${sandboxId}'.`
      : `Timed out waiting for file-system snapshot '${snapshotId}' to become ready.`,
    {
      operation: SNAPSHOT_OPERATION,
      sandboxId,
      domain: CWSANDBOX_ERROR_DOMAIN,
      reason: CWSANDBOX_FSS_WAIT_TIMEOUT,
      ...(snapshotId === undefined ? {} : { fileSystemSnapshotId: snapshotId }),
    },
  );
}

function rejectMultipleScratchVolumes(names: readonly string[] | undefined): void {
  if (names !== undefined && names.length > 1) {
    throw new CWSandboxValidationError(
      `snapshot() cannot choose among multiple scratch volumes (${names.join(", ")}); create the sandbox with a single volume`,
    );
  }
}
