// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import {
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  type CWSandboxTransportErrorOptions,
} from "../errors.js";
import { validateRequestOptions } from "../internal/validation/index.js";
import type { RequestOptions } from "../public/common.js";
import type { BuildLogs, SandboxId } from "../public/sandbox.js";
import type { GetBuildLogsResult } from "../transport/types.js";

const OPERATION = "Read build logs";
const inspectCustom: unique symbol = Symbol.for("nodejs.util.inspect.custom");

/**
 * The presigned URL lives in a private field behind a prototype getter, so it
 * is not an own property: `JSON.stringify`, spread, and `util.inspect` never
 * see it. Errors never carry it either, including as a `cause`.
 */
export class SandboxBuildLogs implements BuildLogs {
  public readonly expireTime: Date | undefined;
  readonly #sandboxId: SandboxId;
  readonly #url: string;

  public constructor(sandboxId: SandboxId, result: GetBuildLogsResult) {
    this.#sandboxId = sandboxId;
    this.#url = result.url;
    this.expireTime = result.expireTime;
  }

  public get url(): string {
    return this.#url;
  }

  public toString(): string {
    return `BuildLogs { url: <redacted>, expireTime: ${this.expireTime?.toISOString() ?? "undefined"} }`;
  }

  public [inspectCustom](): string {
    return this.toString();
  }

  public async text(options: RequestOptions = {}): Promise<string> {
    validateRequestOptions(options);
    const url = parseHttpUrl(this.#url);
    if (url === undefined) {
      throw new CWSandboxTransportError(
        "Build log URL is not an http(s) URL.",
        this.errorOptions(),
      );
    }
    const signals = [
      ...(options.signal === undefined ? [] : [options.signal]),
      ...(options.timeoutMs === undefined ? [] : [AbortSignal.timeout(options.timeoutMs)]),
    ];
    const signal = signals.length === 0 ? undefined : AbortSignal.any(signals);

    let status: number;
    try {
      const response = await fetch(url, {
        credentials: "omit",
        redirect: "manual",
        ...(signal === undefined ? {} : { signal }),
      });
      if (response.ok) {
        return await response.text();
      }
      status = response.status;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (signal?.aborted === true) {
        throw new CWSandboxTimeoutError(
          `Timed out reading build logs after ${String(options.timeoutMs)}ms.`,
          this.errorOptions(),
        );
      }
      // fetch errors can name the URL (an invalid URL error carries it as
      // `input`), so only a short code reaches the message and none is chained.
      throw new CWSandboxTransportError(
        `Build log download failed (${fetchFailureCode(error)}).`,
        this.errorOptions(),
      );
    }
    throw new CWSandboxTransportError(
      `Build log download failed with HTTP ${String(status)}. Links expire within minutes; call getBuildLogs() again for a fresh one.`,
      { ...this.errorOptions(), transportCode: status },
    );
  }

  private errorOptions(): CWSandboxTransportErrorOptions {
    return { operation: OPERATION, sandboxId: this.#sandboxId, transport: "fetch" };
  }
}

function parseHttpUrl(value: string): URL | undefined {
  if (!URL.canParse(value)) {
    return undefined;
  }
  const url = new URL(value);
  return url.protocol === "https:" || url.protocol === "http:" ? url : undefined;
}

function fetchFailureCode(error: unknown): string {
  const cause = error instanceof Error ? error.cause : undefined;
  if (
    cause instanceof Error &&
    "code" in cause &&
    typeof cause.code === "string" &&
    /^[A-Z][A-Z0-9_]*$/.test(cause.code)
  ) {
    return cause.code;
  }
  return error instanceof Error ? error.name : "unknown error";
}
