// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { DEFAULT_LIST_ALL_TIMEOUT_MS } from "../defaults.js";
import { CWSandboxTimeoutError } from "../errors.js";
import {
  DEFAULT_POLL_RETRY_BUDGET_MS,
  retryTransientRpc,
} from "../internal/retry-transient-rpc.js";
import { validateRequestOptions } from "../internal/validation/index.js";
import { validateSetSnapshotBucketConfigOptions } from "../internal/validation/snapshot-bucket.js";
import type { RequestOptions } from "../public/common.js";
import type {
  FileSystemSnapshotBucketConfig,
  SetSnapshotBucketConfigOptions,
} from "../public/snapshot-bucket.js";
import type { SandboxTransport } from "../transport.js";

const GET_OPERATION = "Get file-system snapshot bucket config";
const SET_OPERATION = "Set file-system snapshot bucket config";

export async function getSnapshotBucketConfigRecord(
  transport: SandboxTransport,
  options: RequestOptions = {},
): Promise<FileSystemSnapshotBucketConfig> {
  validateRequestOptions(options);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);

  return retryTransientRpc(
    async ({ timeoutMs }) =>
      transport.getSnapshotBucketConfig({
        timeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
    {
      budgetMs: DEFAULT_POLL_RETRY_BUDGET_MS,
      deadline,
      nonRetryable: [CWSandboxTimeoutError],
      operation: GET_OPERATION,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
}

/**
 * Replace the whole config. Retrying sends the same values again, so a
 * transient failure is retried like a read.
 */
export async function setSnapshotBucketConfigRecord(
  transport: SandboxTransport,
  options: SetSnapshotBucketConfigOptions,
): Promise<FileSystemSnapshotBucketConfig> {
  validateSetSnapshotBucketConfigOptions(options);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);

  return retryTransientRpc(
    async ({ timeoutMs }) =>
      transport.updateSnapshotBucketConfig({
        bucketName: options.bucketName,
        region: options.region ?? "",
        timeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
    {
      budgetMs: DEFAULT_POLL_RETRY_BUDGET_MS,
      deadline,
      nonRetryable: [CWSandboxTimeoutError],
      operation: SET_OPERATION,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
}
