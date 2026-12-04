// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/**
 * Live smoke for headlessServices: read-back on create, inspect, fromId and
 * list; a headless service URL is the sandbox's own address and a
 * non-headless one is not; the backend rejects headless with a public
 * service that has no endpoint.
 */

import { CWSandboxTransportError, type SandboxClient } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
import { beforeAll, describe, expect, it } from "vitest";

import {
  smokeConfig,
  testTimeoutMs,
  uniqueSmokeTag,
  withDedicatedTaggedSandbox,
} from "./helpers.js";

const describeWithCredentials = smokeConfig.hasCredentials ? describe : describe.skip;
const maxLifetimeSeconds = 300;
const ownAddressScript = "import socket; print(socket.gethostbyname(socket.gethostname()))";

describeWithCredentials("live headlessServices smoke", { sequential: true }, () => {
  let client: SandboxClient;

  beforeAll(() => {
    client = createSandboxClientFromEnv();
  });

  for (const headless of [true, false]) {
    it(
      `reads back headlessServices: ${headless} and reports the matching service URL`,
      async () => {
        const tag = uniqueSmokeTag();
        await withDedicatedTaggedSandbox(
          client,
          {
            create: () =>
              client.create({
                headlessServices: headless,
                maxLifetimeSeconds,
                services: [{ name: "http", port: 8080, visibility: "custom" }],
                tags: [tag],
              }),
          },
          async (sandbox) => {
            expect(sandbox.headlessServices).toBe(headless);

            let url: string | undefined;
            const deadline = Date.now() + 60_000;
            while (url === undefined && Date.now() < deadline) {
              const info = await sandbox.inspect();
              expect(info.headlessServices).toBe(headless);
              url = info.serviceUrls?.find((service) => service.port === 8080)?.url;
              if (url === undefined) {
                await new Promise((resolve) => {
                  setTimeout(resolve, 1_000);
                });
              }
            }
            expect(url, "service URL for port 8080").toBeDefined();
            const host = new URL(url ?? "").hostname;
            const own = await sandbox.exec(["python", "-c", ownAddressScript]);
            expect(own.exitCode).toBe(0);
            expect(host === own.stdout.trim()).toBe(headless);

            expect((await client.fromId(sandbox.sandboxId)).headlessServices).toBe(headless);
            const listed = await client.listAll({ tags: [tag] });
            expect(listed.map((entry) => entry.headlessServices)).toEqual([headless]);
          },
        );
      },
      testTimeoutMs,
    );
  }

  it(
    "rejects headlessServices with a public service that has no endpoint",
    async () => {
      const error: unknown = await client
        .create({
          headlessServices: true,
          maxLifetimeSeconds,
          services: [{ name: "http", port: 8080, visibility: "public" }],
          tags: [uniqueSmokeTag()],
        })
        .then(
          async (sandbox) => {
            await sandbox.delete({ missingOk: true });
            throw new Error(`expected a rejection, got sandbox ${sandbox.sandboxId}`);
          },
          (rejection: unknown) => rejection,
        );
      expect(error).toBeInstanceOf(CWSandboxTransportError);
      const transportError = error as CWSandboxTransportError;
      expect(transportError.reason).toBe("CWSANDBOX_INVALID_REQUEST");
      expect(transportError.fieldViolations.map((violation) => violation.field)).toEqual([
        "spec.headless_services",
      ]);
    },
    testTimeoutMs,
  );
});
