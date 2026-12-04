// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import type { RequestOptions } from "./common.js";

/**
 * Who owns the organization's snapshot bucket: CoreWeave
 * (`"cw_managed"`) or the organization (`"bring_your_own"`).
 */
export type FileSystemSnapshotBucketMode = "unspecified" | "cw_managed" | "bring_your_own";

/** The organization's file-system snapshot bucket settings. */
export interface FileSystemSnapshotBucketConfig {
  readonly mode: FileSystemSnapshotBucketMode;
  /** Your own bucket. Omitted when CoreWeave manages the bucket. */
  readonly bucketName?: string;
  /** Region of your own bucket. */
  readonly region?: string;
  /** The bucket snapshots are written to: yours, or the CoreWeave-managed one. */
  readonly effectiveBucketName?: string;
}

export interface SetSnapshotBucketConfigOptions extends RequestOptions {
  /** Your own bucket. `""` switches back to the CoreWeave-managed bucket. */
  readonly bucketName: string;
  /** Region of `bucketName`. The server requires it with a bucket name. */
  readonly region?: string;
}
