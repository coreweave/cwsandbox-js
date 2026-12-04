// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import {
  CWSandboxAuthenticationError,
  CWSandboxUnavailableError,
  CWSandboxValidationError,
} from "../errors.js";
import { createFakeTransport } from "../test/helpers.js";
import type { SandboxTransport } from "../transport.js";
import type { UpdateSnapshotBucketConfigRequest } from "../transport/types.js";
import { getSnapshotBucketConfigRecord, setSnapshotBucketConfigRecord } from "./snapshot-bucket.js";

describe("getSnapshotBucketConfigRecord", () => {
  it("retries a transient failure", async () => {
    let calls = 0;
    const transport: SandboxTransport = {
      ...createFakeTransport(),
      async getSnapshotBucketConfig() {
        calls += 1;
        if (calls === 1) {
          throw new CWSandboxUnavailableError("down");
        }
        return { effectiveBucketName: "managed", mode: "cw_managed" };
      },
    };

    await expect(getSnapshotBucketConfigRecord(transport)).resolves.toEqual({
      effectiveBucketName: "managed",
      mode: "cw_managed",
    });
    expect(calls).toBe(2);
  });
});

describe("setSnapshotBucketConfigRecord", () => {
  function recording(error?: Error): {
    readonly requests: UpdateSnapshotBucketConfigRequest[];
    readonly transport: SandboxTransport;
  } {
    const requests: UpdateSnapshotBucketConfigRequest[] = [];
    const base = createFakeTransport();
    return {
      requests,
      transport: {
        ...base,
        async updateSnapshotBucketConfig(request) {
          requests.push(request);
          if (error !== undefined) {
            throw error;
          }
          return base.updateSnapshotBucketConfig(request);
        },
      },
    };
  }

  it("sends the bucket and region, and an empty name to revert", async () => {
    const { requests, transport } = recording();

    const own = await setSnapshotBucketConfigRecord(transport, {
      bucketName: "org-fss",
      region: "us-east-1",
    });
    const managed = await setSnapshotBucketConfigRecord(transport, { bucketName: "" });

    expect(own).toMatchObject({ bucketName: "org-fss", mode: "bring_your_own" });
    expect(managed.mode).toBe("cw_managed");
    expect(requests).toEqual([
      expect.objectContaining({ bucketName: "org-fss", region: "us-east-1" }),
      expect.objectContaining({ bucketName: "", region: "" }),
    ]);
  });

  it("does not retry a permission failure", async () => {
    const denied = new CWSandboxAuthenticationError("admin only");
    const { requests, transport } = recording(denied);

    await expect(setSnapshotBucketConfigRecord(transport, { bucketName: "b" })).rejects.toBe(
      denied,
    );
    expect(requests).toHaveLength(1);
  });

  it.each([
    [undefined, /bucketName/],
    [{}, /bucketName/],
    [{ bucketName: "b", region: 1 }, /region/],
  ])("rejects invalid options %j", async (options, message) => {
    const { requests, transport } = recording();

    const error = await setSnapshotBucketConfigRecord(transport, options as never).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(CWSandboxValidationError);
    expect((error as Error).message).toMatch(message);
    expect(requests).toEqual([]);
  });
});
