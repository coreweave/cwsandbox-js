// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type { RequestOptions } from "./common.js";
import type { ServiceVisibility } from "./network.js";

/** Live resource availability, reported only for runners your organization owns. */
export interface RunnerResources {
  readonly availableCpuMillicores: number;
  readonly availableMemoryBytes: number;
  readonly availableGpuCount: number;
  readonly runningSandboxes: number;
}

/**
 * A runner visible to your organization. The capacity fields are reported
 * ceilings, not a guarantee that a placement fits. They are `0` when the
 * runner reports no capabilities, and for shared runners, which do not
 * disclose them.
 */
export interface RunnerInfo {
  /** Unique only within `organizationId`. */
  readonly runnerId: string;
  readonly organizationId: string;
  readonly runnerGroupId?: string;
  readonly tags: readonly string[];
  readonly healthy: boolean;
  /** True when the runner belongs to a shared organization. */
  readonly isShared: boolean;
  readonly connectedAt?: Date;
  readonly maxCpuMillicores: number;
  readonly maxMemoryBytes: number;
  readonly maxGpuCount: number;
  readonly supportedGpuTypes: readonly string[];
  /** CPU architectures, for example `"amd64"`. */
  readonly supportedArchitectures: readonly string[];
  readonly supportsPrivileged: boolean;
  readonly availableStorageClasses: readonly string[];
  /** Service visibilities the runner can enforce. */
  readonly supportedServiceVisibilities: readonly ServiceVisibility[];
  /** Present only when requested and reported (`includeResources`). */
  readonly resources?: RunnerResources;
}

/**
 * Filters for `listRunners`. The `minAvailable*` filters run client-side on
 * `resources` and imply `includeResources`; runners without `resources`
 * (shared runners) never match them.
 */
export interface ListRunnersOptions extends RequestOptions {
  readonly runnerGroupId?: string;
  /** Only runners that support this GPU type. */
  readonly gpuType?: string;
  /** Only runners that support this CPU architecture. */
  readonly architecture?: string;
  readonly healthyOnly?: boolean;
  /** Ask for live `resources`. Defaults to `false`. */
  readonly includeResources?: boolean;
  readonly minAvailableCpuMillicores?: number;
  readonly minAvailableMemoryBytes?: number;
  readonly minAvailableGpuCount?: number;
  /** Only runners that can enforce this service visibility. */
  readonly serviceVisibility?: ServiceVisibility;
}

export interface GetRunnerOptions extends RequestOptions {
  /** Organization that owns the runner, as returned by `listRunners`. */
  readonly organizationId: string;
}
