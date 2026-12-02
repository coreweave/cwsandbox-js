// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { CWSandboxValidationError } from "../../errors.js";
import type {
  CreateVolumeOptions,
  DeleteVolumeOptions,
  ListVolumesOptions,
  UpdateVolumeOptions,
  VolumeSource,
  VolumeState,
  WaitUntilVolumeReadyOptions,
} from "../../public/volume.js";
import { validateRequestOptions } from "./index.js";

const VOLUME_STATES: ReadonlySet<string> = new Set<VolumeState>([
  "unspecified",
  "validating",
  "ready",
  "error",
  "deleting",
]);

/** Non-empty only; the backend enforces the `^[a-z][a-z0-9-]{2,62}$` pattern. */
export function validateVolumeId(volumeId: string): void {
  if (typeof volumeId !== "string" || volumeId.trim() === "") {
    throw new CWSandboxValidationError("volumeId must not be empty.");
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateVolumeSource(source: VolumeSource): void {
  if (!isPlainObject(source)) {
    throw new CWSandboxValidationError("source must be an object with pvc or managed.");
  }
  const hasPvc = source["pvc"] !== undefined;
  const hasManaged = source["managed"] !== undefined;
  if (hasPvc === hasManaged) {
    throw new CWSandboxValidationError("source must set exactly one of pvc or managed.");
  }
  if (hasManaged) {
    if (!isPlainObject(source["managed"])) {
      throw new CWSandboxValidationError("source.managed must be an object.");
    }
    return;
  }
  const pvc: unknown = source["pvc"];
  if (!isPlainObject(pvc)) {
    throw new CWSandboxValidationError("source.pvc must be an object.");
  }
  for (const field of ["runnerId", "namespace", "claimName"] as const) {
    const value = pvc[field];
    if (typeof value !== "string" || value.trim() === "") {
      throw new CWSandboxValidationError(`source.pvc.${field} must not be empty.`);
    }
  }
  const subPath = pvc["subPath"];
  if (subPath !== undefined) {
    if (
      typeof subPath !== "string" ||
      subPath === "" ||
      subPath.split("/").some((part) => part === "" || part === "." || part === "..")
    ) {
      throw new CWSandboxValidationError(
        "source.pvc.subPath must be a relative canonical path without '.' or '..'.",
      );
    }
  }
}

export function validateCreateVolumeOptions(options: CreateVolumeOptions): void {
  validateRequestOptions(options);
  if (options.source === undefined) {
    throw new CWSandboxValidationError("source is required: { managed: {} } or { pvc: { ... } }.");
  }
  validateVolumeSource(options.source);
  if (options.readOnly !== undefined && typeof options.readOnly !== "boolean") {
    throw new CWSandboxValidationError("readOnly must be a boolean.");
  }
  if (options.description !== undefined && typeof options.description !== "string") {
    throw new CWSandboxValidationError("description must be a string.");
  }
  if (options.requestId !== undefined) {
    if (typeof options.requestId !== "string" || options.requestId.trim() === "") {
      throw new CWSandboxValidationError("requestId must not be empty.");
    }
  }
}

export function validateListVolumesOptions(options: ListVolumesOptions): void {
  validateRequestOptions(options);
  if (options.states !== undefined) {
    if (!Array.isArray(options.states)) {
      throw new CWSandboxValidationError("states must be an array.");
    }
    for (const state of options.states) {
      if (typeof state !== "string" || !VOLUME_STATES.has(state)) {
        throw new CWSandboxValidationError(
          `states entries must be one of ${[...VOLUME_STATES].map((name) => JSON.stringify(name)).join(", ")}; got ${JSON.stringify(state)}.`,
        );
      }
    }
  }
  if (options.runnerIds !== undefined) {
    if (!Array.isArray(options.runnerIds)) {
      throw new CWSandboxValidationError("runnerIds must be an array.");
    }
    for (const runnerId of options.runnerIds) {
      if (typeof runnerId !== "string" || runnerId.trim() === "") {
        throw new CWSandboxValidationError("runnerIds entries must not be empty.");
      }
    }
  }
}

export function validateUpdateVolumeOptions(options: UpdateVolumeOptions): void {
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new CWSandboxValidationError("options must be an object.");
  }
  validateRequestOptions(options);
  if (typeof options.description !== "string") {
    throw new CWSandboxValidationError("description must be a string.");
  }
}

export function validateDeleteVolumeOptions(options: DeleteVolumeOptions): void {
  validateRequestOptions(options);
  if (options.missingOk !== undefined && typeof options.missingOk !== "boolean") {
    throw new CWSandboxValidationError("missingOk must be a boolean.");
  }
  if (options.force !== undefined && typeof options.force !== "boolean") {
    throw new CWSandboxValidationError("force must be a boolean.");
  }
}

export function validateWaitUntilVolumeReadyOptions(options: WaitUntilVolumeReadyOptions): void {
  validateRequestOptions(options);
  const interval = options.pollIntervalMs;
  if (interval !== undefined && (!Number.isFinite(interval) || interval <= 0)) {
    throw new CWSandboxValidationError("pollIntervalMs must be a positive number.");
  }
}
