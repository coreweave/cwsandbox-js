// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { DEFAULT_LIST_ALL_TIMEOUT_MS, MAX_LIST_ALL_PAGES } from "../defaults.js";
import { CWSandboxTimeoutError, CWSandboxTransportError } from "../errors.js";
import { ignoreMissingSandbox } from "../internal/delete.js";
import {
  DEFAULT_POLL_RETRY_BUDGET_MS,
  retryTransientRpc,
  sleep,
} from "../internal/retry-transient-rpc.js";
import { validateRequestOptions } from "../internal/validation/index.js";
import {
  validateCreateVolumeOptions,
  validateDeleteVolumeOptions,
  validateListVolumesOptions,
  validateUpdateVolumeOptions,
  validateVolumeId,
  validateWaitUntilVolumeReadyOptions,
} from "../internal/validation/volume.js";
import type { RequestOptions } from "../public/common.js";
import type {
  CreateVolumeOptions,
  DeleteVolumeOptions,
  ListVolumesOptions,
  UpdateVolumeOptions,
  VolumeResult,
  VolumeSource,
  WaitUntilVolumeReadyOptions,
} from "../public/volume.js";
import type { SandboxTransport } from "../transport.js";

const GET_OPERATION = "Get volume";
const LIST_OPERATION = "List volumes";
const VALIDATE_OPERATION = "Validate volume";
const WAIT_OPERATION = "Wait for volume";

/** Delay between Get calls in `waitUntilVolumeReady` when none is given. */
export const DEFAULT_VOLUME_POLL_INTERVAL_MS = 2_000;

/**
 * Overall wait budget for `waitUntilVolumeReady` when `timeoutMs` is omitted.
 * Managed storage is usually ready in seconds; a PVC check can take longer.
 */
export const DEFAULT_VOLUME_READY_TIMEOUT_MS = 120_000;

const MANAGED_SOURCE: VolumeSource = { managed: {} };

export async function createVolumeRecord(
  transport: SandboxTransport,
  volumeId: string,
  options: CreateVolumeOptions = {},
): Promise<VolumeResult> {
  validateVolumeId(volumeId);
  validateCreateVolumeOptions(options);
  const { source, ...rest } = options;
  return transport.createVolume({ ...rest, source: source ?? MANAGED_SOURCE, volumeId });
}

export async function getVolumeRecord(
  transport: SandboxTransport,
  volumeId: string,
  options: RequestOptions = {},
): Promise<VolumeResult> {
  validateVolumeId(volumeId);
  validateRequestOptions(options);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);

  return retryTransientRpc(
    async ({ timeoutMs }) =>
      transport.getVolume({
        volumeId,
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

export async function listVolumeRecords(
  transport: SandboxTransport,
  options: ListVolumesOptions = {},
): Promise<readonly VolumeResult[]> {
  validateListVolumesOptions(options);

  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);
  const seenTokens = new Set<string>();
  const volumes: VolumeResult[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_LIST_ALL_PAGES; page += 1) {
    options.signal?.throwIfAborted();

    const result = await retryTransientRpc(
      async () => {
        const pageTimeoutMs = deadline - Date.now();
        if (pageTimeoutMs <= 0) {
          throw new CWSandboxTimeoutError(`${LIST_OPERATION} timed out during pagination.`, {
            operation: LIST_OPERATION,
          });
        }
        return transport.listVolumes({
          timeoutMs: pageTimeoutMs,
          ...(pageToken === undefined ? {} : { pageToken }),
          ...(options.states === undefined ? {} : { states: options.states }),
          ...(options.runnerIds === undefined ? {} : { runnerIds: options.runnerIds }),
          ...(options.signal === undefined ? {} : { signal: options.signal }),
        });
      },
      {
        budgetMs: DEFAULT_POLL_RETRY_BUDGET_MS,
        deadline,
        nonRetryable: [CWSandboxTimeoutError],
        operation: LIST_OPERATION,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
    );

    volumes.push(...result.volumes);

    const nextPageToken = result.nextPageToken;
    if (nextPageToken === undefined || nextPageToken === "") {
      return volumes;
    }
    if (seenTokens.has(nextPageToken)) {
      throw new CWSandboxTransportError(
        `${LIST_OPERATION} pagination loop detected: repeated page token.`,
        { operation: LIST_OPERATION },
      );
    }
    seenTokens.add(nextPageToken);
    pageToken = nextPageToken;
  }

  throw new CWSandboxTransportError(
    `${LIST_OPERATION} pagination exceeded ${MAX_LIST_ALL_PAGES} pages.`,
    { operation: LIST_OPERATION },
  );
}

export async function updateVolumeRecord(
  transport: SandboxTransport,
  volumeId: string,
  options: UpdateVolumeOptions,
): Promise<VolumeResult> {
  validateVolumeId(volumeId);
  validateUpdateVolumeOptions(options);
  return transport.updateVolume({ ...options, volumeId });
}

export async function deleteVolumeRecord(
  transport: SandboxTransport,
  volumeId: string,
  options: DeleteVolumeOptions = {},
): Promise<void> {
  validateVolumeId(volumeId);
  validateDeleteVolumeOptions(options);
  const { missingOk, ...requestOptions } = options;
  await ignoreMissingSandbox(
    transport.deleteVolume({
      ...requestOptions,
      volumeId,
      ...(missingOk === true ? { allowMissing: true } : {}),
    }),
    missingOk === true,
  );
}

export async function validateVolumeRecord(
  transport: SandboxTransport,
  volumeId: string,
  options: RequestOptions = {},
): Promise<VolumeResult> {
  validateVolumeId(volumeId);
  validateRequestOptions(options);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_LIST_ALL_TIMEOUT_MS);

  return retryTransientRpc(
    async ({ timeoutMs }) =>
      transport.validateVolume({
        volumeId,
        timeoutMs,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      }),
    {
      budgetMs: DEFAULT_POLL_RETRY_BUDGET_MS,
      deadline,
      nonRetryable: [CWSandboxTimeoutError],
      operation: VALIDATE_OPERATION,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    },
  );
}

/**
 * Poll Get until the Volume is `ready`. An `error` state fails immediately
 * with the backend's `stateReason`; `deleting` fails too, since it will never
 * become ready.
 */
export async function waitUntilVolumeReady(
  transport: SandboxTransport,
  volumeId: string,
  options: WaitUntilVolumeReadyOptions = {},
): Promise<VolumeResult> {
  validateVolumeId(volumeId);
  validateWaitUntilVolumeReadyOptions(options);
  const deadline = Date.now() + (options.timeoutMs ?? DEFAULT_VOLUME_READY_TIMEOUT_MS);
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_VOLUME_POLL_INTERVAL_MS;

  while (true) {
    options.signal?.throwIfAborted();
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw new CWSandboxTimeoutError(`${WAIT_OPERATION} '${volumeId}' timed out before READY.`, {
        operation: WAIT_OPERATION,
      });
    }

    const volume = await getVolumeRecord(transport, volumeId, {
      timeoutMs: remainingMs,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });

    switch (volume.state) {
      case "ready":
        return volume;
      case "error":
      case "deleting":
        throw new CWSandboxTransportError(
          `Volume '${volumeId}' is ${volume.state}${
            volume.stateReason === undefined ? "" : `: ${volume.stateReason}`
          }`,
          { operation: WAIT_OPERATION },
        );
      default:
        break;
    }

    await sleep(Math.min(pollIntervalMs, Math.max(deadline - Date.now(), 0)), options.signal);
  }
}
