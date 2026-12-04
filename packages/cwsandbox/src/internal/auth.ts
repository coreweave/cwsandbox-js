// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { CWSandboxConfigurationError } from "../errors.js";
import type { SandboxAuth, SandboxAuthHeaders, SandboxAuthStrategy } from "../public/auth.js";

/** Built-in CoreWeave API-key auth: `authorization: Bearer <apiKey>`. */
export function apiKeyAuth(apiKey: string): SandboxAuthHeaders {
  const trimmed = apiKey.trim();
  if (trimmed === "") {
    throw new CWSandboxConfigurationError("CWSandbox API key is required.");
  }
  return { authorization: `Bearer ${trimmed}` };
}

export function isAuthStrategy(auth: SandboxAuth): auth is SandboxAuthStrategy {
  return typeof (auth as { readonly headers?: unknown }).headers === "function";
}

function isAuthHeaders(value: unknown): value is SandboxAuthHeaders {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((header) => typeof header === "string")
  );
}

export function validateAuth(auth: SandboxAuth): void {
  if (typeof auth === "object" && auth !== null && (isAuthStrategy(auth) || isAuthHeaders(auth))) {
    return;
  }
  throw new CWSandboxConfigurationError(
    "auth must be an object of string headers or a strategy with a headers() method.",
  );
}

/** Runs the strategy and checks its result. Throws whatever the strategy throws. */
export async function resolveAuthStrategyHeaders(
  strategy: SandboxAuthStrategy,
): Promise<SandboxAuthHeaders> {
  const headers: unknown = await strategy.headers();
  if (!isAuthHeaders(headers)) {
    throw new Error("headers() must return an object of string headers.");
  }
  return headers;
}
