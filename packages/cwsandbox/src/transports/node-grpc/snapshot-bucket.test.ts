// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FileSystemSnapshotBucketConfig,
  FileSystemSnapshotBucketMode,
} from "./generated/coreweave/sandbox/v1/settings.js";
import { GrpcSandboxTransport } from "./grpc-transport.js";
import { toSdkSnapshotBucketConfig } from "./mappers.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("snapshot bucket config mapper", () => {
  it("maps a bring-your-own config", () => {
    expect(
      toSdkSnapshotBucketConfig(
        FileSystemSnapshotBucketConfig.create({
          bucketName: "org-fss",
          effectiveBucketName: "org-fss",
          mode: FileSystemSnapshotBucketMode.BRING_YOUR_OWN,
          region: "us-east-1",
        }),
      ),
    ).toEqual({
      bucketName: "org-fss",
      effectiveBucketName: "org-fss",
      mode: "bring_your_own",
      region: "us-east-1",
    });
  });

  it("omits empty fields and maps unknown modes to unspecified", () => {
    expect(
      toSdkSnapshotBucketConfig(
        FileSystemSnapshotBucketConfig.create({
          effectiveBucketName: "managed",
          mode: FileSystemSnapshotBucketMode.CW_MANAGED,
        }),
      ),
    ).toEqual({ effectiveBucketName: "managed", mode: "cw_managed" });
    expect(
      toSdkSnapshotBucketConfig(
        FileSystemSnapshotBucketConfig.create({ mode: 7 as FileSystemSnapshotBucketMode }),
      ),
    ).toEqual({ mode: "unspecified" });
  });
});

describe("GrpcSandboxTransport snapshot bucket config", () => {
  it("replaces the whole config without an update mask", async () => {
    const grpc = new GrpcSandboxTransport({ apiKey: "test", baseUrl: "http://127.0.0.1:1" });
    const update = vi
      .spyOn(grpc.clients.settingsClient, "updateFileSystemSnapshotBucketConfig")
      .mockImplementation(
        () =>
          ({
            response: Promise.resolve(
              FileSystemSnapshotBucketConfig.create({
                effectiveBucketName: "managed",
                mode: FileSystemSnapshotBucketMode.CW_MANAGED,
              }),
            ),
          }) as unknown as ReturnType<
            typeof grpc.clients.settingsClient.updateFileSystemSnapshotBucketConfig
          >,
      );

    const config = await grpc.updateSnapshotBucketConfig({
      bucketName: "",
      region: "",
      timeoutMs: 7,
    });

    expect(update.mock.calls[0]?.[0]).toEqual({
      fileSystemSnapshotBucketConfig: {
        bucketName: "",
        effectiveBucketName: "",
        mode: FileSystemSnapshotBucketMode.UNSPECIFIED,
        region: "",
      },
    });
    expect(update.mock.calls[0]?.[1]).toMatchObject({ timeout: 7 });
    expect(config).toEqual({ effectiveBucketName: "managed", mode: "cw_managed" });
  });
});
