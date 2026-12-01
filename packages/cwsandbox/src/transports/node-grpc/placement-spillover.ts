// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { RpcError } from "@protobuf-ts/runtime-rpc";

import {
  CWSANDBOX_ERROR_DOMAIN,
  CWSANDBOX_RUNNER_OVERLOADED,
  CWSANDBOX_RUNNER_UNAVAILABLE,
} from "../../internal/error-info.js";
import type { StartSandboxRequest } from "../../transport/types.js";
import { parseStatusDetailsFromMetadata } from "./error-info.js";

const CWSANDBOX_RESOURCE_CEILING_EXCEEDED = "CWSANDBOX_RESOURCE_CEILING_EXCEEDED";

/** Reasons that mean the first placement mode cannot place the sandbox. */
const SPILLOVER_REASONS: ReadonlySet<string> = new Set([
  "CWSANDBOX_RUNNER_CAPACITY_EXHAUSTED",
  "CWSANDBOX_PLACEMENT_REJECTED",
  "CWSANDBOX_PLACEMENT_CONSTRAINT_UNSATISFIED",
  "CWSANDBOX_NO_SUITABLE_RUNNER",
  CWSANDBOX_RUNNER_OVERLOADED,
  CWSANDBOX_RUNNER_UNAVAILABLE,
  CWSANDBOX_RESOURCE_CEILING_EXCEEDED,
]);

const SPILLOVER_CODES: ReadonlySet<string> = new Set([
  "RESOURCE_EXHAUSTED",
  "FAILED_PRECONDITION",
  "UNAVAILABLE",
]);

function isSpilloverEligible(error: unknown): boolean {
  if (!(error instanceof RpcError)) {
    return false;
  }
  const details = parseStatusDetailsFromMetadata(error.meta);
  if (
    details?.domain !== CWSANDBOX_ERROR_DOMAIN ||
    details.reason === undefined ||
    !SPILLOVER_REASONS.has(details.reason)
  ) {
    return false;
  }
  // Ceilings can differ between modes. Any other INVALID_ARGUMENT is the caller's.
  return details.reason === CWSANDBOX_RESOURCE_CEILING_EXCEEDED
    ? error.code === "INVALID_ARGUMENT"
    : SPILLOVER_CODES.has(error.code);
}

/**
 * Runs `create` once per placement attempt: the first mode, then the other
 * mode once if the first cannot place the sandbox. `timeoutMs` is one deadline
 * across both attempts. `create` must build a new request body (and request
 * ID) on each call.
 */
export async function createWithPlacementSpillover<T>(
  request: StartSandboxRequest,
  create: (request: StartSandboxRequest) => Promise<T>,
): Promise<T> {
  const spillover = request.placementSpillover ?? "strict";
  if (spillover === "strict") {
    return create(request);
  }
  const [first, second] =
    spillover === "cks_then_serverless"
      ? (["cks", "serverless"] as const)
      : (["serverless", "cks"] as const);
  const deadline = request.timeoutMs === undefined ? undefined : Date.now() + request.timeoutMs;

  let primaryError: unknown;
  try {
    return await create({ ...request, placementMode: first });
  } catch (error) {
    if (!isSpilloverEligible(error)) {
      throw error;
    }
    primaryError = error;
  }

  const timeoutMs = deadline === undefined ? undefined : deadline - Date.now();
  if (timeoutMs !== undefined && timeoutMs <= 0) {
    throw primaryError;
  }
  // protobuf-ts does not cancel a call whose signal is already aborted.
  if (request.signal?.aborted === true) {
    const cancelled = new RpcError("Create cancelled before placement spillover", "CANCELLED");
    cancelled.cause = request.signal.reason;
    throw cancelled;
  }
  try {
    return await create({
      ...request,
      placementMode: second,
      ...(second === "serverless" ? { runnerIds: [] } : {}),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
    });
  } catch (error) {
    if (error instanceof Error && error.cause === undefined) {
      error.cause = primaryError;
    }
    throw error;
  }
}
