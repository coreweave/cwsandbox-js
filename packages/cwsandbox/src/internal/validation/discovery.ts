// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { CWSandboxValidationError } from "../../errors.js";
import type { GetRunnerOptions, ListRunnersOptions } from "../../public/discovery.js";
import type { ServiceVisibility } from "../../public/network.js";
import {
  validateNonNegativeInteger,
  validateOptionalBoolean,
  validateOptionalNonBlankString,
  validateRequestOptions,
} from "./index.js";

const SERVICE_VISIBILITIES: ReadonlySet<string> = new Set<ServiceVisibility>([
  "custom",
  "private",
  "public",
]);

export function validateListRunnersOptions(options: ListRunnersOptions): void {
  validateRequestOptions(options);
  validateOptionalNonBlankString(options.runnerGroupId, "runnerGroupId");
  validateOptionalNonBlankString(options.gpuType, "gpuType");
  validateOptionalNonBlankString(options.architecture, "architecture");
  validateOptionalBoolean(options.healthyOnly, "healthyOnly");
  validateOptionalBoolean(options.includeResources, "includeResources");
  validateNonNegativeInteger(options.minAvailableCpuMillicores, "minAvailableCpuMillicores");
  validateNonNegativeInteger(options.minAvailableMemoryBytes, "minAvailableMemoryBytes");
  validateNonNegativeInteger(options.minAvailableGpuCount, "minAvailableGpuCount");
  if (
    options.serviceVisibility !== undefined &&
    !SERVICE_VISIBILITIES.has(options.serviceVisibility)
  ) {
    throw new CWSandboxValidationError(
      `serviceVisibility must be "public", "private", or "custom".`,
    );
  }
}

export function validateGetRunnerOptions(runnerId: string, options: GetRunnerOptions): void {
  if (typeof runnerId !== "string" || runnerId.trim() === "") {
    throw new CWSandboxValidationError("runnerId must not be empty.");
  }
  // Untyped callers can omit the options object; report the missing field.
  const organizationId = (options as GetRunnerOptions | undefined)?.organizationId;
  if (typeof organizationId !== "string" || organizationId.trim() === "") {
    throw new CWSandboxValidationError("organizationId must not be empty.");
  }
  validateRequestOptions(options);
}
