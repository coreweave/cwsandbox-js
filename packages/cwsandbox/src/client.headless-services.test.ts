// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import { CWSandboxValidationError } from "./errors.js";
import type { SandboxClient } from "./public/client.js";
import type { SandboxRunFromFileOptions } from "./public/sandbox.js";
import { createClient, createFakeTransport } from "./test/helpers.js";
import type { SandboxTransport } from "./transport.js";

const compose = new TextEncoder().encode("services:\n  main:\n    image: python:3.11\n");

type CreatePath = (client: SandboxClient, headlessServices: boolean) => Promise<unknown>;

const createPaths: readonly (readonly [string, CreatePath])[] = [
  ["create", (client, headlessServices) => client.create({ headlessServices })],
  ["run", (client, headlessServices) => client.run(["sleep", "1"], { headlessServices })],
  [
    "runFromTemplate",
    (client, headlessServices) => client.runFromTemplate("tmpl", { headlessServices }),
  ],
];

function recordingTransport(echo = true): {
  readonly sent: (boolean | undefined)[];
  readonly transport: SandboxTransport;
} {
  const sent: (boolean | undefined)[] = [];
  const result = { headlessServices: echo, sandboxId: "sandbox-1", status: "running" as const };
  return {
    sent,
    transport: {
      ...createFakeTransport(),
      async start(request) {
        sent.push(request.headlessServices);
        return result;
      },
      async startFromTemplate(request) {
        sent.push(request.headlessServices);
        return result;
      },
      async get() {
        return result;
      },
      async list() {
        return { sandboxes: [result] };
      },
    },
  };
}

describe("headless services", () => {
  it.each(createPaths)("%s sends headlessServices to the transport", async (_name, start) => {
    const { sent, transport } = recordingTransport();

    await start(createClient(transport), true);
    await start(createClient(transport), false);

    expect(sent).toEqual([true, false]);
  });

  it("leaves headlessServices unset when omitted", async () => {
    const { sent, transport } = recordingTransport();
    const client = createClient(transport);

    await client.create();
    await client.runFromTemplate("tmpl");

    expect(sent).toEqual([undefined, undefined]);
  });

  it.each(createPaths)("%s rejects a non-boolean before the transport", async (_name, start) => {
    const { sent, transport } = recordingTransport();

    await expect(start(createClient(transport), "yes" as unknown as boolean)).rejects.toThrow(
      "headlessServices must be a boolean.",
    );
    expect(sent).toEqual([]);
  });

  it("runFromFile rejects headlessServices", async () => {
    const options = { headlessServices: true, primaryService: "main" };

    await expect(
      createClient().runFromFile(compose, options as SandboxRunFromFileOptions),
    ).rejects.toThrow(CWSandboxValidationError);
    await expect(
      createClient().runFromFile(compose, options as SandboxRunFromFileOptions),
    ).rejects.toThrow("headlessServices is not supported with from-file sandboxes.");
  });

  it("reads headlessServices back on handles, refreshes, fromId, and listAll", async () => {
    const { transport } = recordingTransport();
    const client = createClient(transport);

    const created = await client.create({ headlessServices: true });
    expect(created.headlessServices).toBe(true);
    await created.inspect();
    expect(created.headlessServices).toBe(true);
    expect((await client.fromId("sandbox-1")).headlessServices).toBe(true);
    expect((await client.listAll()).map((sandbox) => sandbox.headlessServices)).toEqual([true]);
  });

  it("reports the backend value, not the requested one", async () => {
    const { transport } = recordingTransport(false);

    const sandbox = await createClient(transport).create({ headlessServices: true });

    expect(sandbox.headlessServices).toBe(false);
  });
});
