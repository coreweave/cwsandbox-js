// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { DEFAULT_LIST_ALL_TIMEOUT_MS } from "../defaults.js";
import { CWSandboxTimeoutError } from "../errors.js";
import {
  DEFAULT_POLL_RETRY_BUDGET_MS,
  retryTransientRpc,
} from "../internal/retry-transient-rpc.js";
import {
  validateGetRunnerOptions,
  validateListRunnersOptions,
} from "../internal/validation/discovery.js";
import type { GetRunnerOptions, ListRunnersOptions, RunnerInfo } from "../public/discovery.js";
import type { SandboxTransport } from "../transport.js";
import { collectAllPages } from "./collect-pages.js";

const LIST_OPERATION = "List runners";
const GET_OPERATION = "Get runner";

export async function listRunnerRecords(
  transport: SandboxTransport,
  options: ListRunnersOptions = {},
): Promise<readonly RunnerInfo[]> {
  validateListRunnersOptions(options);
  const { minAvailableCpuMillicores, minAvailableGpuCount, minAvailableMemoryBytes } = options;
  const filtersOnResources =
    minAvailableCpuMillicores !== undefined ||
    minAvailableMemoryBytes !== undefined ||
    minAvailableGpuCount !== undefined;

  const runners = await collectAllPages(LIST_OPERATION, options, async (page) => {
    const result = await transport.listRunners({
      ...page,
      ...(options.architecture === undefined ? {} : { architecture: options.architecture }),
      ...(options.gpuType === undefined ? {} : { gpuType: options.gpuType }),
      ...(options.healthyOnly === undefined ? {} : { healthyOnly: options.healthyOnly }),
      includeResources: options.includeResources === true || filtersOnResources,
      ...(options.runnerGroupId === undefined ? {} : { runnerGroupId: options.runnerGroupId }),
      ...(options.serviceVisibility === undefined
        ? {}
        : { serviceVisibility: options.serviceVisibility }),
    });
    return { items: result.runners, nextPageToken: result.nextPageToken };
  });

  if (!filtersOnResources) {
    return runners;
  }
  return runners.filter(({ resources }) => {
    if (resources === undefined) {
      return false;
    }
    return (
      resources.availableCpuMillicores >= (minAvailableCpuMillicores ?? 0) &&
      resources.availableMemoryBytes >= (minAvailableMemoryBytes ?? 0) &&
      resources.availableGpuCount >= (minAvailableGpuCount ?? 0)
    );
  });
}

export async function getRunnerRecord(
  transport: SandboxTransport,
  runnerId: string,
  options: GetRunnerOptions,
): Promise<RunnerInfo> {
  validateGetRunnerOptions(runnerId, options);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);

  return retryTransientRpc(
    async ({ timeoutMs }) =>
      transport.getRunner({
        organizationId: options.organizationId,
        runnerId,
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
