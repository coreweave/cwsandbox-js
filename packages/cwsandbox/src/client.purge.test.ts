// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import { CWSandboxValidationError } from "./errors.js";
import type { PurgeOptions } from "./public/sandbox.js";
import { createClient, createFakeTransport } from "./test/helpers.js";
import type { SandboxTransport } from "./transport.js";

function recordingTransport(): {
  readonly requests: PurgeOptions[];
  readonly transport: SandboxTransport;
} {
  const requests: PurgeOptions[] = [];
  return {
    requests,
    transport: {
      ...createFakeTransport(),
      async purge(options) {
        requests.push(options);
        return {
          failedSandboxIds: ["sbx-2"],
          purgeCount: 1,
          retryableFailedSandboxIds: ["sbx-2"],
        };
      },
    },
  };
}

describe("SandboxClient.purge", () => {
  it("sends the selector and returns the transport result", async () => {
    const { requests, transport } = recordingTransport();

    await expect(
      createClient(transport).purge({ dryRun: true, tags: ["team-a", "run-1"], timeoutMs: 500 }),
    ).resolves.toEqual({
      failedSandboxIds: ["sbx-2"],
      purgeCount: 1,
      retryableFailedSandboxIds: ["sbx-2"],
    });
    expect(requests).toEqual([{ dryRun: true, tags: ["team-a", "run-1"], timeoutMs: 500 }]);
  });

  it("accepts purgeAll on its own", async () => {
    const { requests, transport } = recordingTransport();

    await createClient(transport).purge({ purgeAll: true });
    await createClient(transport).purge({ purgeAll: true, tags: [] });

    expect(requests).toEqual([{ purgeAll: true }, { purgeAll: true, tags: [] }]);
  });

  it.each<[string, PurgeOptions, RegExp]>([
    ["neither selector", {}, /needs non-empty tags/],
    ["empty tags", { tags: [] }, /needs non-empty tags/],
    ["dryRun only", { dryRun: true }, /needs non-empty tags/],
    ["purgeAll false", { purgeAll: false }, /needs non-empty tags/],
    ["both selectors", { purgeAll: true, tags: ["team-a"] }, /not both/],
  ])("rejects %s before the transport", async (_name, options, message) => {
    const { requests, transport } = recordingTransport();

    const error = await createClient(transport)
      .purge(options)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(CWSandboxValidationError);
    expect(error).toHaveProperty("message", expect.stringMatching(message));
    expect(requests).toEqual([]);
  });

  it.each<[string, unknown]>([
    ["missing options", undefined],
    ["truthy non-boolean purgeAll", { purgeAll: 1 }],
    ["string purgeAll", { purgeAll: "true", tags: ["team-a"] }],
    ["non-boolean dryRun", { dryRun: "false", tags: ["team-a"] }],
    ["invalid tag", { tags: ["bad tag"] }],
    ["duplicate tags", { tags: ["team-a", "team-a"] }],
    ["negative timeout", { tags: ["team-a"], timeoutMs: -1 }],
  ])("rejects %s before the transport", async (_name, options) => {
    const { requests, transport } = recordingTransport();

    await expect(createClient(transport).purge(options as PurgeOptions)).rejects.toBeInstanceOf(
      CWSandboxValidationError,
    );
    expect(requests).toEqual([]);
  });
});
