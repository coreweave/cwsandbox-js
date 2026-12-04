// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { afterEach, describe, expect, it } from "vitest";

import { SandboxClient } from "../client.js";
import {
  CWSandboxAuthenticationError,
  CWSandboxConfigurationError,
  CWSandboxNotFoundError,
  CWSandboxValidationError,
} from "../errors.js";
import type { SandboxAuth, SandboxAuthHeaders, SandboxAuthStrategy } from "../public/auth.js";
import {
  type HeaderCaptureServer,
  startHeaderCaptureServer,
} from "../test/header-capture-server.js";
import {
  DEFAULT_BASE_URL,
  DEFAULT_CONTAINER_IMAGE,
  DEFAULT_KEEP_ALIVE_COMMAND,
  apiKeyAuth,
  createSandboxClient,
  createSandboxClientFromEnv,
} from "./index.js";

describe("createSandboxClient", () => {
  it("creates a gRPC-backed sandbox client", () => {
    const client = createSandboxClient({
      apiKey: "test-key",
      baseUrl: "https://sandbox.example.com/",
    });

    expect(client).toBeInstanceOf(SandboxClient);
  });

  it("accepts a default data-plane mode", () => {
    const client = createSandboxClient({ apiKey: "test-key", dataPlaneMode: "gateway" });

    expect(client).toBeInstanceOf(SandboxClient);
  });

  it("rejects an invalid data-plane mode at runtime", () => {
    expect(() =>
      createSandboxClient({
        apiKey: "test-key",
        dataPlaneMode: "invalid" as "auto",
      }),
    ).toThrow(CWSandboxValidationError);
  });

  it("throws a typed configuration error when the API key is blank", () => {
    expect(() => createSandboxClient({ apiKey: "   " })).toThrow(CWSandboxConfigurationError);
  });

  it("throws a typed configuration error when the base URL is malformed", () => {
    expect(() => createSandboxClient({ apiKey: "test-key", baseUrl: "not a url" })).toThrow(
      CWSandboxConfigurationError,
    );
  });

  it("throws a typed configuration error when the base URL protocol is unsupported", () => {
    expect(() => createSandboxClient({ apiKey: "test-key", baseUrl: "ftp://example.com" })).toThrow(
      CWSandboxConfigurationError,
    );
  });
});

describe("createSandboxClientFromEnv", () => {
  it("reads API credentials from the environment", () => {
    const client = createSandboxClientFromEnv({
      CWSANDBOX_API_KEY: "test-key",
    });

    expect(client).toBeInstanceOf(SandboxClient);
  });

  it("reads the base URL from the environment", () => {
    const client = createSandboxClientFromEnv({
      CWSANDBOX_API_KEY: "test-key",
      CWSANDBOX_BASE_URL: "https://sandbox.example.com/",
    });

    expect(client).toBeInstanceOf(SandboxClient);
  });

  it("throws a typed configuration error when the API key is missing", () => {
    expect(() => createSandboxClientFromEnv({})).toThrow(CWSandboxConfigurationError);
  });

  it("exports the default base URL for Node helpers", () => {
    expect(DEFAULT_BASE_URL).toBe("https://api.cwsandbox.com");
  });

  it("exports the default container image for Node helpers", () => {
    expect(DEFAULT_CONTAINER_IMAGE).toBe("python:3.11");
  });

  it("exports the recommended keep-alive command for multi-operation sandboxes", () => {
    expect(DEFAULT_KEEP_ALIVE_COMMAND).toEqual([
      "/bin/sh",
      "-lc",
      "trap 'exit 0' TERM INT; sleep infinity & wait",
    ]);
  });
});

describe("apiKeyAuth", () => {
  it("builds a trimmed bearer authorization header", () => {
    expect(apiKeyAuth(" test-key ")).toEqual({ authorization: "Bearer test-key" });
  });

  it("throws a typed configuration error when the API key is blank", () => {
    expect(() => apiKeyAuth("  ")).toThrow(CWSandboxConfigurationError);
  });
});

describe("client auth", () => {
  let server: HeaderCaptureServer | undefined;

  afterEach(() => {
    server?.close();
    server = undefined;
  });

  async function startServer(): Promise<HeaderCaptureServer> {
    server = await startHeaderCaptureServer();
    return server;
  }

  it("sends the API key as a bearer token", async () => {
    const { baseUrl, requests } = await startServer();
    const client = createSandboxClient({ apiKey: " test-key ", baseUrl });

    await expect(client.list()).rejects.toThrow(CWSandboxNotFoundError);

    expect(requests.map((request) => request.headers["authorization"])).toEqual([
      "Bearer test-key",
    ]);
  });

  it("sends the environment API key as a bearer token", async () => {
    const { baseUrl, requests } = await startServer();
    const client = createSandboxClientFromEnv({
      CWSANDBOX_API_KEY: "env-key",
      CWSANDBOX_BASE_URL: baseUrl,
    });

    await expect(client.list()).rejects.toThrow(CWSandboxNotFoundError);

    expect(requests.map((request) => request.headers["authorization"])).toEqual(["Bearer env-key"]);
  });

  it("sends static auth headers in place of an API key", async () => {
    const { baseUrl, requests } = await startServer();
    const client = createSandboxClient({
      auth: { Authorization: "Bearer custom", "x-team": "research" },
      baseUrl,
    });

    await expect(client.list()).rejects.toThrow(CWSandboxNotFoundError);

    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers).toMatchObject({
      authorization: "Bearer custom",
      "x-team": "research",
    });
  });

  it("asks an auth strategy for fresh headers before each request", async () => {
    const { baseUrl, requests } = await startServer();
    let calls = 0;
    const auth: SandboxAuthStrategy = {
      async headers() {
        calls += 1;
        return { authorization: `Bearer token-${calls}` };
      },
    };
    const client = createSandboxClient({ auth, baseUrl });

    await expect(client.list()).rejects.toThrow(CWSandboxNotFoundError);
    await expect(client.list()).rejects.toThrow(CWSandboxNotFoundError);

    expect(calls).toBe(2);
    expect(requests.map((request) => request.headers["authorization"])).toEqual([
      "Bearer token-1",
      "Bearer token-2",
    ]);
  });

  it.each<[string, SandboxAuthStrategy["headers"], string]>([
    [
      "throws",
      () => {
        throw new Error("token expired");
      },
      "token expired",
    ],
    ["rejects", () => Promise.reject(new Error("token expired")), "token expired"],
    ["returns no headers", () => null as unknown as SandboxAuthHeaders, "headers() must return"],
    [
      "returns a non-string header",
      () => ({ authorization: 42 }) as unknown as SandboxAuthHeaders,
      "headers() must return",
    ],
    ["returns an invalid header name", () => ({ "bad header": "x" }), "illegal characters"],
  ])(
    "fails the request with CWSandboxAuthenticationError when the strategy %s",
    async (_case, headers, message) => {
      const { baseUrl, requests } = await startServer();
      const client = createSandboxClient({ auth: { headers }, baseUrl });

      const error = await client.list().catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(CWSandboxAuthenticationError);
      expect(error).toMatchObject({
        operation: "List sandboxes",
        transportCode: "UNAUTHENTICATED",
      });
      expect((error as Error).message).toContain(message);
      expect(requests).toEqual([]);
    },
  );

  it("rejects apiKey and auth together", () => {
    expect(() => createSandboxClient({ apiKey: "test-key", auth: { authorization: "x" } })).toThrow(
      CWSandboxConfigurationError,
    );
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["an array", ["Bearer x"]],
    ["a non-string header", { authorization: 42 }],
    ["headers that are not a function", { headers: { authorization: "Bearer x" } }],
  ])("rejects auth that is %s", (_case, auth) => {
    expect(() => createSandboxClient({ auth: auth as SandboxAuth })).toThrow(
      CWSandboxConfigurationError,
    );
  });
});
