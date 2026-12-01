// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { SandboxClient } from "../client.js";
import { CWSandboxConfigurationError } from "../errors.js";
import { apiKeyAuth, validateAuth } from "../internal/auth.js";
import { validateDataPlaneMode } from "../internal/validation/index.js";
import type { SandboxAuth } from "../public/auth.js";
import type { SandboxClient as SandboxClientInterface } from "../public/client.js";
import type { DataPlaneMode } from "../public/data-plane.js";
import { createGrpcFileAdapter } from "../transports/node-grpc/file-adapter.js";
import { GrpcSandboxTransport } from "../transports/node-grpc/grpc-transport.js";

export { DEFAULT_KEEP_ALIVE_COMMAND } from "../defaults.js";
export { apiKeyAuth } from "../internal/auth.js";
export { DEFAULT_CONTAINER_IMAGE } from "../transports/node-grpc/mappers.js";

export const DEFAULT_BASE_URL = "https://api.cwsandbox.com";
type EnvironmentValue = string | undefined;

export interface CWSandboxEnvironment extends Readonly<Record<string, EnvironmentValue>> {
  readonly CWSANDBOX_API_KEY?: string;
  readonly CWSANDBOX_BASE_URL?: string;
}

export interface NodeSandboxClientOptions {
  /** CoreWeave Sandbox API key, sent as a bearer token. Pass `apiKey` or `auth`, not both. */
  readonly apiKey?: string;
  /**
   * Custom auth for every API request this client makes: static headers, or a
   * strategy whose `headers()` runs before each request. Pass `apiKey` or
   * `auth`, not both.
   */
  readonly auth?: SandboxAuth;
  readonly baseUrl?: string;
  readonly dataPlaneMode?: DataPlaneMode;
}

export function createSandboxClient(options: NodeSandboxClientOptions): SandboxClientInterface {
  const auth = clientAuth(options);
  validateDataPlaneMode(options.dataPlaneMode);

  const baseUrl = normalizeBaseUrl(options.baseUrl);
  const transport = new GrpcSandboxTransport({ auth, baseUrl });
  const fileAdapter = createGrpcFileAdapter(transport.clients, transport.directDataPlane);

  return new SandboxClient({
    fileAdapter,
    transport,
    ...(options.dataPlaneMode === undefined ? {} : { dataPlaneMode: options.dataPlaneMode }),
  });
}

export function createSandboxClientFromEnv(
  env: CWSandboxEnvironment = process.env,
): SandboxClientInterface {
  const apiKey = env.CWSANDBOX_API_KEY ?? "";
  const baseUrl = env.CWSANDBOX_BASE_URL?.trim();

  return createSandboxClient({
    apiKey,
    ...(baseUrl ? { baseUrl } : {}),
  });
}

function clientAuth(options: NodeSandboxClientOptions): SandboxAuth {
  if (options.auth === undefined) {
    return apiKeyAuth(options.apiKey ?? "");
  }
  if (options.apiKey !== undefined) {
    throw new CWSandboxConfigurationError("Pass either apiKey or auth, not both.");
  }
  validateAuth(options.auth);
  return options.auth;
}

function normalizeBaseUrl(baseUrl: string | undefined): string {
  const value = baseUrl?.trim().replace(/\/+$/, "");
  return value === undefined || value === "" ? DEFAULT_BASE_URL : value;
}
