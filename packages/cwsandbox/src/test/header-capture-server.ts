// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { once } from "node:events";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";

export interface CapturedRequest {
  readonly headers: http2.IncomingHttpHeaders;
  /** RPC method name, for example `GetSandbox`. */
  readonly method: string;
}

export interface HeaderCaptureServer {
  readonly baseUrl: string;
  readonly requests: readonly CapturedRequest[];
  close(): void;
}

/**
 * Local plaintext HTTP/2 server that records each gRPC request's headers and
 * answers every call with NOT_FOUND, which the SDK does not retry.
 */
export async function startHeaderCaptureServer(): Promise<HeaderCaptureServer> {
  const server = http2.createServer();
  const requests: CapturedRequest[] = [];
  server.on("stream", (stream, headers) => {
    requests.push({ headers, method: String(headers[":path"]).split("/").pop() ?? "" });
    stream.respond(
      { ":status": 200, "content-type": "application/grpc", "grpc-status": "5" },
      { endStream: true },
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close() {
      server.close();
    },
  };
}
