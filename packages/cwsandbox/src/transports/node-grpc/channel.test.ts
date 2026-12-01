// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { once } from "node:events";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { CWSandboxNotFoundError } from "../../errors.js";
import type { SandboxAuthStrategy } from "../../public/auth.js";
import {
  type HeaderCaptureServer,
  startHeaderCaptureServer,
} from "../../test/header-capture-server.js";
import { createGrpcClients } from "./channel.js";
import { DirectDataPlane } from "./direct-data-plane.js";
import {
  SandboxDataPermission,
  StreamLogsRequest,
} from "./generated/coreweave/sandbox/v1/sandbox.js";

const MIN_WINDOW_BYTES = 4 * 1024 * 1024;

describe("createGrpcClients", () => {
  let server: http2.Http2Server | undefined;

  afterEach(async () => {
    server?.close();
    server = undefined;
  });

  it("advertises a large HTTP/2 receive window for the stream and the connection", async () => {
    server = http2.createServer();
    const sessionSeen = once(server, "session") as Promise<[http2.ServerHttp2Session]>;
    server.on("stream", (stream) => {
      stream.respond(
        { ":status": 200, "content-type": "application/grpc", "grpc-status": "12" },
        { endStream: true },
      );
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;

    const { client } = createGrpcClients({
      apiKey: "test-key",
      baseUrl: `http://127.0.0.1:${port}`,
    });
    const call = client.getSandbox({ sandboxId: "sandbox-1" }).response.catch(() => undefined);
    const [session] = await sessionSeen;
    await call;

    // The HTTP/2 default is 64 KiB, which caps a large read at 64 KiB per round trip.
    expect(session.remoteSettings.initialWindowSize).toBeGreaterThanOrEqual(MIN_WINDOW_BYTES);
    expect(session.state.remoteWindowSize).toBeGreaterThanOrEqual(MIN_WINDOW_BYTES);
  });
});

describe("createGrpcClients auth strategy", () => {
  let server: HeaderCaptureServer | undefined;

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  function countingStrategy(): SandboxAuthStrategy & { readonly calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      headers() {
        calls += 1;
        return { authorization: `Bearer token-${calls}`, "x-call": String(calls) };
      },
    };
  }

  it("sends strategy headers on unary and streaming gateway calls", async () => {
    server = await startHeaderCaptureServer();
    const auth = countingStrategy();
    const { client } = createGrpcClients({ auth, baseUrl: server.baseUrl });

    await expect(client.getSandbox({ sandboxId: "sandbox-1" }).response).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      client.streamLogs(StreamLogsRequest.create({ sandboxId: "sandbox-1" })).status,
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(auth.calls()).toBe(2);
    expect(
      server.requests.map((request) => [request.method, request.headers["authorization"]]),
    ).toEqual([
      ["GetSandbox", "Bearer token-1"],
      ["StreamLogs", "Bearer token-2"],
    ]);
  });

  it("sends strategy headers on the direct data-plane credential request", async () => {
    server = await startHeaderCaptureServer();
    const auth = countingStrategy();
    const { client } = createGrpcClients({ auth, baseUrl: server.baseUrl });
    const directDataPlane = new DirectDataPlane(client);

    await expect(
      directDataPlane.acquire({
        dataPlaneMode: "direct",
        permission: SandboxDataPermission.EXEC,
        sandboxId: "sandbox-1",
      }),
    ).rejects.toBeInstanceOf(CWSandboxNotFoundError);

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.method).toBe("ConnectSandbox");
    expect(server.requests[0]?.headers).toMatchObject({
      authorization: "Bearer token-1",
      "x-call": "1",
    });
  });
});
