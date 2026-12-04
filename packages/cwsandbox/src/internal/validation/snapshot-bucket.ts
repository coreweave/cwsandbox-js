// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { CWSandboxValidationError } from "../../errors.js";
import type { SetSnapshotBucketConfigOptions } from "../../public/snapshot-bucket.js";
import { validateRequestOptions } from "./index.js";

export function validateSetSnapshotBucketConfigOptions(
  options: SetSnapshotBucketConfigOptions,
): void {
  // Untyped callers can omit the options object; report the missing field.
  const bucketName = (options as SetSnapshotBucketConfigOptions | undefined)?.bucketName;
  if (typeof bucketName !== "string") {
    throw new CWSandboxValidationError(
      'bucketName must be a string; pass "" for the CoreWeave-managed bucket.',
    );
  }
  validateRequestOptions(options);
  if (options.region !== undefined && typeof options.region !== "string") {
    throw new CWSandboxValidationError("region must be a string.");
  }
}
