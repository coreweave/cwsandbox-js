// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

/** Header names and values sent with each CoreWeave Sandbox API request. */
export type SandboxAuthHeaders = Readonly<Record<string, string>>;

/**
 * Supplies auth headers for each CoreWeave Sandbox API request, so tokens can
 * refresh. `headers()` runs before every request; cache inside it if fetching
 * a token is expensive. A throw, a rejection, or a value that is not an
 * object of strings fails that request with `CWSandboxAuthenticationError`.
 */
export interface SandboxAuthStrategy {
  headers(): SandboxAuthHeaders | Promise<SandboxAuthHeaders>;
}

/** Static auth headers, or a strategy that supplies them per request. */
export type SandboxAuth = SandboxAuthHeaders | SandboxAuthStrategy;
