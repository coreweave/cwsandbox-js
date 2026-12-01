// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type { Milliseconds, RequestOptions } from "./common.js";

/** Lifecycle state reported by the backend. */
export type VolumeState = "unspecified" | "validating" | "ready" | "error" | "deleting";

/**
 * Where sandboxes that mount the Volume can run. `clusterLocal` pins them to
 * the runner that owns the backing store; `global` places them anywhere.
 */
export type VolumeLocality = "unspecified" | "clusterLocal" | "global";

/**
 * An existing PersistentVolumeClaim on one of your runners, registered by
 * reference. Sandboxes that mount it are scheduled on that runner.
 */
export interface PvcVolumeSource {
  /** Runner whose cluster holds the claim. Also the scheduling pin. */
  readonly runnerId: string;
  /** Kubernetes namespace of the claim. */
  readonly namespace: string;
  /** PersistentVolumeClaim name. */
  readonly claimName: string;
  /** Relative, canonical path inside the claim to treat as the Volume root. */
  readonly subPath?: string;
}

/**
 * Platform-managed persistent storage. The backend provisions and owns it, so
 * no bucket, credentials, or runner pin are needed, and several sandboxes can
 * mount the same Volume at once. Writers must close or fsync a file before
 * other sandboxes can rely on seeing the change; other mounts may cache file
 * contents and directory listings, so coordinate concurrent writes to one file
 * yourself. It has no fields today; pass `{}`.
 */
export type ManagedVolumeSource = Record<never, never>;

/**
 * What backs a Volume, fixed at create time. Exactly one of `pvc` or
 * `managed` is set. Narrow with `"pvc" in source` or `source.pvc`.
 */
export type VolumeSource =
  | { readonly pvc: PvcVolumeSource; readonly managed?: never }
  | { readonly managed: ManagedVolumeSource; readonly pvc?: never };

export interface VolumeResult {
  /** Caller-chosen, org-unique name given at create time. */
  readonly volumeId: string;
  /** Absent only when the backend reports no recognized source. */
  readonly source?: VolumeSource;
  /** Volume-level read-only floor: every mount of the Volume is read-only. */
  readonly readOnly: boolean;
  readonly description: string;
  readonly state: VolumeState;
  /** Customer-actionable detail for non-`ready` states. */
  readonly stateReason?: string;
  readonly locality: VolumeLocality;
  /** Observed from the claim for PVC sources, e.g. `["ReadWriteMany"]`. */
  readonly accessModes: readonly string[];
  /** Observed capacity as a Kubernetes quantity, e.g. `"100Gi"`. */
  readonly capacity?: string;
  /** Non-terminal sandboxes currently attached. */
  readonly attachedSandboxCount: number;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
  readonly lastValidatedAt?: Date;
}

export interface CreateVolumeOptions extends RequestOptions {
  /**
   * Backing source: exactly one of `{ managed: {} }` or `{ pvc: { ... } }`.
   * Omitted means `{ managed: {} }`. Setting both, or neither, is a type
   * error on a literal and a `CWSandboxValidationError` at runtime.
   */
  readonly source?: VolumeSource;
  /** Make every mount of the Volume read-only. Immutable after create. */
  readonly readOnly?: boolean;
  /** Human description; the only field an update can change. */
  readonly description?: string;
  /** Idempotency key; retrying with the same key returns the same Volume. */
  readonly requestId?: string;
}

export interface ListVolumesOptions extends RequestOptions {
  /** Return Volumes in any of these states. Omitted means all states. */
  readonly states?: readonly VolumeState[];
  /** Return PVC Volumes owned by any of these runners. */
  readonly runnerIds?: readonly string[];
}

export interface UpdateVolumeOptions extends RequestOptions {
  /** New description. The source and `readOnly` cannot change. */
  readonly description: string;
}

export interface DeleteVolumeOptions extends RequestOptions {
  /** Succeed when the Volume is already gone. */
  readonly missingOk?: boolean;
  /**
   * For a PVC Volume whose runner is permanently gone, drop the registration
   * and keep the claim. Managed storage ignores it.
   */
  readonly force?: boolean;
}

export interface WaitUntilVolumeReadyOptions extends RequestOptions {
  /** Delay between Get calls while the Volume is still `validating`. */
  readonly pollIntervalMs?: Milliseconds;
}
