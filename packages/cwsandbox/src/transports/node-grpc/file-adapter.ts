// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import {
  CWSandboxFileError,
  CWSandboxStreamBackpressureError,
  CWSandboxStreamTruncatedError,
  CWSandboxTimeoutError,
  CWSandboxTransportError,
  CWSandboxValidationError,
} from "../../errors.js";
import {
  CWSANDBOX_FILE_IO_FAILED,
  CWSANDBOX_FILE_IS_DIRECTORY,
  CWSANDBOX_FILE_NOT_FOUND,
  CWSANDBOX_FILE_TRUNCATED,
  isRunnerOverloadedError,
} from "../../internal/error-info.js";
import {
  STAT_INTEGRITY_TIMEOUT_MS,
  STREAMING_OUTPUT_QUEUE_SIZE,
  STREAMING_READ_STDERR_CAP_BYTES,
  STREAMING_WRITE_CHUNK_SIZE,
  TRUNCATION_CHECK_MIN_BYTES,
} from "../../internal/file-limits.js";
import { AsyncQueue } from "../../streaming/async-queue.js";
import type {
  FileAdapter,
  ReadFileRequest,
  ReadFileResult,
  ReadStreamRequest,
  RunScriptRequest,
  RunScriptResult,
  WriteFileRequest,
  WriteStreamRequest,
} from "../../transport/file-adapter.js";
import type { GrpcClients } from "./channel.js";
import type { DirectDataPlane, DirectDataPlaneLease } from "./direct-data-plane.js";
import { isGrpcUnavailable, isRunnerShardRetiringError } from "./errors.js";
import { startExecSession } from "./exec-session.js";
import type { SandboxServiceClient } from "./generated/coreweave/sandbox/v1/sandbox.client.js";
import {
  ReadFileRequest as ProtoReadFileRequest,
  SandboxDataPermission,
  WriteFileRequest as ProtoWriteFileRequest,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import { toProtoContainerTarget } from "./mappers.js";
import {
  HINTED_RETRY_MAX_ATTEMPTS,
  type HintedRetryOptions,
  isRunnerOverloaded,
  retryHintedUnavailable,
} from "./retry-hinted-unavailable.js";
import { toRpcOptions, withGrpcErrorMapping } from "./rpc.js";

/**
 * Least time left for the Gateway fallback after overload retries run out.
 * Below it, throw the overload so a starved call does not turn it into a
 * timeout. Matches the 1s auto-mode budget for setting up the direct path.
 */
const OVERLOAD_GATEWAY_MIN_MS = 1_000;

/**
 * Explicit `files.writeStream` script: direct `cat >` (no temp-and-rename).
 * A mid-stream cancel or transport error may leave a partial file.
 */
const WRITE_STREAM_DIRECT_SCRIPT = [
  "path=$1",
  'if [ -d "$path" ]; then',
  '  printf "%s\\n" "Path is a directory: $path" >&2',
  "  exit 3",
  "fi",
  'if ! cat > "$path"; then',
  '  printf "%s\\n" "Failed to write input stream to $path" >&2',
  "  exit 1",
  "fi",
].join("\n");

/**
 * Buffered-write fallback script: stage to a sibling temp file, verify size,
 * then `mv` onto the target so a mid-failure does not truncate an existing
 * destination.
 */
const WRITE_STREAM_ATOMIC_SCRIPT = [
  "path=$1",
  "expected=$2",
  'if [ -d "$path" ]; then',
  '  printf "%s\\n" "Path is a directory: $path" >&2',
  "  exit 3",
  "fi",
  'tmp="$path.tmp.$$"',
  "trap 'rm -f \"$tmp\"' EXIT",
  'if ! cat > "$tmp"; then',
  '  printf "%s\\n" "Failed to write input stream to temp for $path" >&2',
  '  rm -f "$tmp"',
  "  exit 1",
  "fi",
  'actual=$(wc -c < "$tmp") || { rm -f "$tmp"; exit 1; }',
  "set -- $actual",
  "actual=$1",
  'if [ "$actual" != "$expected" ]; then',
  '  printf "%s\\n" "Expected $expected bytes but wrote $actual bytes; temp write incomplete" >&2',
  '  rm -f "$tmp"',
  "  exit 1",
  "fi",
  'if ! mv -f "$tmp" "$path"; then',
  '  printf "%s\\n" "Failed to rename temp file onto $path" >&2',
  '  rm -f "$tmp"',
  "  exit 1",
  "fi",
  "trap - EXIT",
].join("\n");

const READ_STREAM_SCRIPT = [
  "path=$1",
  'if [ ! -e "$path" ]; then',
  '  printf "%s\\n" "File not found: $path" >&2',
  "  exit 2",
  "fi",
  'if [ -d "$path" ]; then',
  '  printf "%s\\n" "Path is a directory: $path" >&2',
  "  exit 3",
  "fi",
  'cat < "$path"',
].join("\n");

const STAT_SCRIPT = 'stat -c %s -- "$1" 2>/dev/null';

type UnaryFileClient = Pick<SandboxServiceClient, "readFile" | "writeFile">;
type UnaryFileRetry = Pick<HintedRetryOptions, "maxAttempts" | "retryable">;
type StreamExecClient = Pick<SandboxServiceClient, "streamExec">;

export function createGrpcFileAdapter(
  clients: Pick<GrpcClients, "client">,
  directDataPlane?: DirectDataPlane,
): FileAdapter {
  return {
    read: (request) => selectedReadFile(clients.client, directDataPlane, request),
    write: (request) => selectedWriteFile(clients.client, directDataPlane, request),
    readStream: (request) => selectedReadStream(clients.client, directDataPlane, request),
    writeStream: (request) => selectedWriteStream(clients.client, directDataPlane, request),
    runScript: (request) => selectedRunScript(clients.client, directDataPlane, request),
  };
}

async function selectedRunScript(
  gatewayClient: SandboxServiceClient,
  directDataPlane: DirectDataPlane | undefined,
  request: RunScriptRequest,
): Promise<RunScriptResult> {
  // stdin is a buffer, so a direct call refused by a retiring shard is safe to
  // replay once on a new lease (same policy as readStream).
  for (let attempt = 0; ; attempt += 1) {
    const lease = await acquireFileLease(
      directDataPlane,
      request,
      SandboxDataPermission.STREAM_EXEC,
    );
    let discard = false;
    try {
      return await grpcRunScript(lease?.client ?? gatewayClient, request);
    } catch (error) {
      if (lease !== undefined && isGrpcUnavailable(error)) {
        discard = true;
        await lease.discard();
      }
      if (lease !== undefined && attempt === 0 && isRunnerShardRetiringError(error)) {
        continue;
      }
      throw error;
    } finally {
      await lease?.release({ discard });
    }
  }
}

async function grpcRunScript(
  streamingClient: StreamExecClient,
  request: RunScriptRequest,
): Promise<RunScriptResult> {
  const session = await startExecSession(streamingClient, {
    command: request.command,
    sandboxId: request.sandboxId,
    stdin: request.stdin !== undefined,
    ...(request.container === undefined ? {} : { container: request.container }),
    ...(request.signal === undefined ? {} : { signal: request.signal }),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
  });
  const decoder = new TextDecoder();
  let exitCode: number | undefined;
  let stdout = "";
  let stderr = "";
  const collect = (async () => {
    for await (const frame of session.frames) {
      switch (frame.type) {
        case "stdout":
          stdout += decoder.decode(frame.data, { stream: true });
          break;
        case "stderr":
          if (stderr.length < STREAMING_READ_STDERR_CAP_BYTES) {
            stderr += new TextDecoder().decode(frame.data);
          }
          break;
        case "exit":
          exitCode = frame.exitCode;
          break;
        case "error":
          throw frame.error;
        case "ready":
          break;
      }
    }
  })();
  // Observed below; keep an early rejection from being reported as unhandled
  // while stdin is still being written.
  const settled = collect.catch(() => undefined);
  try {
    const { input } = session;
    const { stdin } = request;
    if (stdin !== undefined && input !== undefined) {
      const send = (async () => {
        for await (const chunk of iterateFileChunks(stdin)) {
          await input.write(chunk);
        }
        await input.close();
      })();
      send.catch(() => undefined);
      try {
        // A write can stay pending forever once the stream has ended (for
        // example at its deadline), so stop waiting when the stream settles.
        await Promise.race([send, settled]);
      } catch (error) {
        // A script that reads a counted number of bytes may exit before the
        // close frame is sent; its exit status is what counts.
        await collect;
        if (exitCode === undefined) {
          throw error;
        }
      }
    }
    await collect;
  } catch (error) {
    session.cancel(error);
    throw error;
  }
  if (exitCode === undefined) {
    throw new CWSandboxFileError("Upload directory exec ended without exit status from sandbox", {
      operation: "Upload directory",
      reason: CWSANDBOX_FILE_IO_FAILED,
      sandboxId: request.sandboxId,
    });
  }
  return { exitCode, stderr: stderr.trim(), stdout };
}

async function selectedWriteFile(
  gatewayClient: SandboxServiceClient,
  directDataPlane: DirectDataPlane | undefined,
  request: WriteFileRequest,
): Promise<void> {
  await withRetiringFileRetry(
    gatewayClient,
    directDataPlane,
    request,
    SandboxDataPermission.WRITE_FILE,
    (client, attemptRequest, retry) => grpcWriteFile(client, attemptRequest, retry),
  );
}

async function selectedReadFile(
  gatewayClient: SandboxServiceClient,
  directDataPlane: DirectDataPlane | undefined,
  request: ReadFileRequest,
): Promise<ReadFileResult> {
  return withRetiringFileRetry(
    gatewayClient,
    directDataPlane,
    request,
    SandboxDataPermission.READ_FILE,
    (client, attemptRequest, retry) => grpcReadFile(client, attemptRequest, retry),
  );
}

function selectedReadStream(
  gatewayClient: SandboxServiceClient,
  directDataPlane: DirectDataPlane | undefined,
  request: ReadStreamRequest,
): AsyncIterable<Uint8Array> {
  return {
    async *[Symbol.asyncIterator]() {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const lease = await acquireFileLease(
          directDataPlane,
          request,
          SandboxDataPermission.STREAM_EXEC,
        );
        let discard = false;
        let delivered = false;
        try {
          for await (const chunk of grpcReadStream(lease?.client ?? gatewayClient, request)) {
            delivered = true;
            yield chunk;
          }
          return;
        } catch (error) {
          if (lease !== undefined && isGrpcUnavailable(error)) {
            discard = true;
            await lease.discard();
          }
          if (
            lease !== undefined &&
            !delivered &&
            attempt === 0 &&
            isRunnerShardRetiringError(error)
          ) {
            continue;
          }
          throw error;
        } finally {
          await lease?.release({ discard });
        }
      }
    },
  };
}

async function selectedWriteStream(
  gatewayClient: SandboxServiceClient,
  directDataPlane: DirectDataPlane | undefined,
  request: WriteStreamRequest,
): Promise<void> {
  const lease = await acquireFileLease(directDataPlane, request, SandboxDataPermission.STREAM_EXEC);
  let discard = false;
  try {
    await grpcWriteStream(lease?.client ?? gatewayClient, request);
  } catch (error) {
    if (lease !== undefined && isGrpcUnavailable(error)) {
      discard = true;
      await lease.discard();
    }
    throw error;
  } finally {
    await lease?.release({ discard });
  }
}

async function withRetiringFileRetry<TRequest extends ReadFileRequest | WriteFileRequest, TResult>(
  gatewayClient: SandboxServiceClient,
  directDataPlane: DirectDataPlane | undefined,
  request: TRequest,
  permission: SandboxDataPermission,
  run: (
    client: UnaryFileClient,
    request: TRequest,
    retry: UnaryFileRetry | undefined,
  ) => Promise<TResult>,
): Promise<TResult> {
  const deadline = request.timeoutMs === undefined ? undefined : Date.now() + request.timeoutMs;
  let overloaded: unknown;
  for (let attempt = 0; attempt < 2 && overloaded === undefined; attempt += 1) {
    const lease = await acquireFileLease(directDataPlane, request, permission);
    let discard = false;
    try {
      if (lease !== undefined) {
        // Honor RetryInfo when the runner rejects a direct call as overloaded. The
        // runner refuses before running the call, so replaying a write is safe.
        return await run(lease.client, request, { retryable: isRunnerOverloaded });
      }
      // Count a retired direct call against the same limit as Gateway retries.
      return await run(gatewayClient, request, gatewayRetry(permission, attempt));
    } catch (error) {
      if (lease !== undefined && isGrpcUnavailable(error)) {
        discard = true;
        await lease.discard();
      }
      if (lease !== undefined && attempt === 0 && isRunnerShardRetiringError(error)) {
        continue;
      }
      if (
        lease !== undefined &&
        (request.dataPlaneMode ?? "auto") === "auto" &&
        isRunnerOverloadedError(error)
      ) {
        overloaded = error;
        continue;
      }
      throw error;
    } finally {
      await lease?.release({ discard });
    }
  }
  if (overloaded === undefined) {
    throw new Error("unreachable");
  }

  // Overload retries ran out: send the call through the Gateway in the time left.
  const remaining = deadline === undefined ? undefined : deadline - Date.now();
  if (remaining !== undefined && remaining < OVERLOAD_GATEWAY_MIN_MS) {
    throw overloaded;
  }
  return run(
    gatewayClient,
    remaining === undefined ? request : { ...request, timeoutMs: remaining },
    gatewayRetry(permission, 0),
  );
}

function gatewayRetry(
  permission: SandboxDataPermission,
  attempt: number,
): UnaryFileRetry | undefined {
  return permission === SandboxDataPermission.READ_FILE
    ? { maxAttempts: HINTED_RETRY_MAX_ATTEMPTS - attempt }
    : undefined;
}

function acquireFileLease(
  directDataPlane: DirectDataPlane | undefined,
  request:
    | ReadFileRequest
    | ReadStreamRequest
    | RunScriptRequest
    | WriteFileRequest
    | WriteStreamRequest,
  permission: SandboxDataPermission,
): Promise<DirectDataPlaneLease | undefined> {
  if (directDataPlane === undefined) {
    return Promise.resolve(undefined);
  }
  return directDataPlane.acquire({
    dataPlaneMode: request.dataPlaneMode ?? "auto",
    permission,
    sandboxId: request.sandboxId,
    ...(request.signal === undefined ? {} : { signal: request.signal }),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
  });
}

async function grpcWriteFile(
  client: UnaryFileClient,
  request: WriteFileRequest,
  retry: UnaryFileRetry | undefined,
): Promise<void> {
  const call = async (timeoutMs: number | undefined) =>
    client.writeFile(
      ProtoWriteFileRequest.create({
        container: toProtoContainerTarget(request.container),
        content: request.content,
        path: request.path,
        sandboxId: request.sandboxId,
      }),
      toRpcOptions({
        ...(request.signal === undefined ? {} : { signal: request.signal }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
    ).response;
  await withGrpcErrorMapping(
    "Write file",
    () => callWithRetry("Write file", call, request, retry),
    {
      filepath: request.path,
      sandboxId: request.sandboxId,
    },
  );
}

async function grpcReadFile(
  client: UnaryFileClient,
  request: ReadFileRequest,
  retry: UnaryFileRetry | undefined,
): Promise<ReadFileResult> {
  const call = async (timeoutMs: number | undefined) =>
    client.readFile(
      ProtoReadFileRequest.create({
        container: toProtoContainerTarget(request.container),
        path: request.path,
        sandboxId: request.sandboxId,
      }),
      toRpcOptions({
        ...(request.signal === undefined ? {} : { signal: request.signal }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
      }),
    ).response;
  const response = await withGrpcErrorMapping(
    "Read file",
    () => callWithRetry("Read file", call, request, retry),
    { filepath: request.path, sandboxId: request.sandboxId },
  );

  return { content: response.content };
}

function callWithRetry<T>(
  operation: string,
  call: (timeoutMs: number | undefined) => Promise<T>,
  request: ReadFileRequest | WriteFileRequest,
  retry: UnaryFileRetry | undefined,
): Promise<T> {
  if (retry === undefined) {
    return call(request.timeoutMs);
  }
  return retryHintedUnavailable(call, {
    ...retry,
    operation,
    ...(request.signal === undefined ? {} : { signal: request.signal }),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
  });
}

function grpcReadStream(
  streamingClient: StreamExecClient,
  request: ReadStreamRequest,
): AsyncIterable<Uint8Array> {
  return {
    [Symbol.asyncIterator]() {
      return grpcReadStreamIterator(streamingClient, request);
    },
  };
}

async function* grpcReadStreamIterator(
  streamingClient: StreamExecClient,
  request: ReadStreamRequest,
): AsyncGenerator<Uint8Array, void, undefined> {
  const deadline = request.timeoutMs === undefined ? undefined : Date.now() + request.timeoutMs;
  request.signal?.throwIfAborted();
  throwIfReadTimedOut(deadline, request.sandboxId);

  let expectedSize = request.expectedSize;
  if (expectedSize === undefined) {
    const remaining = remainingMs(deadline);
    const statTimeoutMs =
      remaining === undefined
        ? STAT_INTEGRITY_TIMEOUT_MS
        : Math.min(STAT_INTEGRITY_TIMEOUT_MS, remaining);
    expectedSize = await statFileSize(streamingClient, request, statTimeoutMs);
    request.signal?.throwIfAborted();
    throwIfReadTimedOut(deadline, request.sandboxId);
  }

  const catTimeoutMs = remainingMs(deadline);
  if (catTimeoutMs === 0) {
    throw new CWSandboxTimeoutError("Read file timed out.", {
      operation: "Read file",
      sandboxId: request.sandboxId,
    });
  }

  const outputQueue = new AsyncQueue<Uint8Array>(STREAMING_OUTPUT_QUEUE_SIZE);

  let session;
  try {
    session = await startExecSession(streamingClient, {
      command: ["/bin/sh", "-c", READ_STREAM_SCRIPT, "cwsandbox-read-file-streaming", request.path],
      sandboxId: request.sandboxId,
      ...(request.container === undefined ? {} : { container: request.container }),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
      ...(catTimeoutMs === undefined ? {} : { timeoutMs: catTimeoutMs }),
    });
  } catch (error) {
    throwReadStreamFailure(request.signal, error, request.sandboxId);
  }

  const onAbort = (): void => {
    session.cancel(request.signal?.reason);
  };
  request.signal?.addEventListener("abort", onAbort, { once: true });

  let exitCode: number | undefined;
  const stderrChunks: Uint8Array[] = [];
  let stderrBytes = 0;
  let delivered = 0;

  // Collect frames in the background; push stdout to queue.
  const collect = (async () => {
    try {
      for await (const frame of session.frames) {
        switch (frame.type) {
          case "stdout":
            await outputQueue.push(frame.data.slice());
            delivered += frame.data.byteLength;
            break;
          case "stderr":
            stderrBytes = appendCappedStderr(stderrChunks, stderrBytes, frame.data);
            break;
          case "exit":
            exitCode = frame.exitCode;
            break;
          case "error":
            outputQueue.fail(remapReadFileTimeout(frame.error, request.sandboxId));
            return;
          case "ready":
            break;
        }
      }
      outputQueue.close();
    } catch (error) {
      outputQueue.fail(remapReadFileTimeout(error, request.sandboxId));
    }
  })();

  let settled = false;
  let failure: Error | undefined;
  try {
    request.signal?.throwIfAborted();
    for await (const chunk of outputQueue) {
      request.signal?.throwIfAborted();
      yield chunk;
    }

    await collect;
    settled = true;

    if (exitCode !== 0) {
      throw mapReadStreamExit(
        request.sandboxId,
        request.path,
        exitCode ?? -1,
        decodeStderr(stderrChunks),
      );
    }

    verifyNoTruncation(request.sandboxId, request.path, delivered, expectedSize);
  } catch (error) {
    request.signal?.throwIfAborted();
    const remapped = remapReadFileTimeout(error, request.sandboxId);
    failure = remapped;
    throw remapped;
  } finally {
    request.signal?.removeEventListener("abort", onAbort);
    if (!settled) {
      // Early abandon: close quietly so a blocked push unblocks. Real errors fail the queue.
      if (failure !== undefined) {
        outputQueue.fail(failure);
      } else {
        outputQueue.close();
      }
      session.cancel(failure);
      try {
        await collect;
      } catch {
        // Do not mask the consumer error (or quiet abandon) with cleanup failures.
      }
    }
  }
}

async function grpcWriteStream(
  streamingClient: StreamExecClient,
  request: WriteStreamRequest,
): Promise<void> {
  const script =
    request.mode === "atomic" ? WRITE_STREAM_ATOMIC_SCRIPT : WRITE_STREAM_DIRECT_SCRIPT;

  const args: [string, ...string[]] =
    request.mode === "atomic"
      ? [
          "/bin/sh",
          "-c",
          script,
          "cwsandbox-write-file",
          request.path,
          String(request.expectedBytes ?? 0),
        ]
      : ["/bin/sh", "-c", script, "cwsandbox-write-file-streaming", request.path];

  const session = await startExecSession(streamingClient, {
    command: args,
    sandboxId: request.sandboxId,
    ...(request.container === undefined ? {} : { container: request.container }),
    stdin: true,
    ...(request.signal !== undefined ? { signal: request.signal } : {}),
    ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
  });

  const input = session.input;
  if (input === undefined) {
    throw new CWSandboxTransportError("Expected stdin on file write session.", {
      operation: "Write file",
      sandboxId: request.sandboxId,
      transport: "grpc",
    });
  }

  let exitCode: number | undefined;
  let stderr = "";

  const collect = (async () => {
    for await (const frame of session.frames) {
      switch (frame.type) {
        case "stderr":
          stderr += new TextDecoder().decode(frame.data);
          break;
        case "exit":
          exitCode = frame.exitCode;
          break;
        case "error":
          throw frame.error;
        case "ready":
        case "stdout":
          break;
      }
    }
  })();

  // Observed by `await collect` below; this handler also keeps an early stream
  // failure from being reported as unhandled while stdin is still being written.
  let streamSettled = false;
  const settled = collect.then(
    () => {
      streamSettled = true;
      return undefined;
    },
    () => {
      streamSettled = true;
      return undefined;
    },
  );
  // A stdin write, or the caller's source, can stay pending forever once the
  // stream has ended (for example at its deadline or on abort), so stop
  // waiting when the stream settles. Resolves to `undefined` in that case.
  const untilSettled = <T>(pending: Promise<T>): Promise<Awaited<T> | undefined> =>
    Promise.race([pending, settled]);

  // Driven by hand, not with `for await`, so a source that never yields
  // cannot outlive the stream either.
  const source = request.source;
  const sourceIterator = isAsyncIterable(source) ? source[Symbol.asyncIterator]() : undefined;
  const chunks = iterateFileChunks(
    sourceIterator === undefined ? source : { [Symbol.asyncIterator]: () => sourceIterator },
  );
  let sourceStalled = false;
  let closing = false;
  try {
    try {
      for (;;) {
        request.signal?.throwIfAborted();
        const next = await untilSettled(chunks.next());
        if (next === undefined) {
          sourceStalled = true;
          break;
        }
        if (next.done === true || streamSettled) {
          break;
        }
        await untilSettled(input.write(next.value.slice()));
        if (streamSettled) {
          break;
        }
      }
      if (!streamSettled) {
        closing = true;
        await untilSettled(input.close());
      }
    } finally {
      // Not awaited: a source stuck in `next()` would never finish `return()`.
      void chunks.return(undefined).catch(() => undefined);
      if (sourceStalled) {
        // `chunks.return()` waits behind the pending `next()`, so ask the
        // caller's source to stop directly.
        void Promise.resolve()
          .then(() => sourceIterator?.return?.())
          .catch(() => undefined);
      }
    }

    await collect;

    // `cat` exits only at end of input, so exit 0 before stdin was closed
    // means the stream ended early. The atomic script checks the byte count
    // itself.
    if (exitCode === 0 && !closing && request.mode === "direct") {
      throw new CWSandboxFileError(
        `Failed to stream-write file '${request.path}': the write command exited before all data was sent. The target may be partial or truncated.`,
        {
          filepath: request.path,
          operation: "Write file",
          reason: CWSANDBOX_FILE_IO_FAILED,
          sandboxId: request.sandboxId,
        },
      );
    }

    if (exitCode !== 0) {
      const detail = stderr.trim() || `write command exited with status ${exitCode ?? -1}`;
      const reason = exitCode === 3 ? CWSANDBOX_FILE_IS_DIRECTORY : CWSANDBOX_FILE_IO_FAILED;
      const message =
        request.mode === "atomic"
          ? `Failed to write file '${request.path}' via exec-stream fallback: ${detail}. The destination was not replaced (temp write / rename failed).`
          : `Failed to stream-write file '${request.path}': ${detail}. The target may be partial or truncated.`;
      throw new CWSandboxFileError(message, {
        filepath: request.path,
        operation: "Write file",
        reason,
        sandboxId: request.sandboxId,
      });
    }
  } catch (caught) {
    // An abort ends the stream first, so report the caller's reason rather
    // than the stream error it caused.
    const error: unknown = request.signal?.aborted === true ? request.signal.reason : caught;
    session.cancel(error);
    try {
      await collect;
    } catch {
      // Do not mask the original write failure with collector cleanup errors.
    }
    if (
      error instanceof CWSandboxFileError ||
      error instanceof CWSandboxStreamBackpressureError ||
      error instanceof CWSandboxStreamTruncatedError ||
      error instanceof CWSandboxValidationError
    ) {
      throw error;
    }
    if (isAbortError(error)) {
      throw error;
    }
    throw new CWSandboxFileError(
      `Failed to ${request.mode === "atomic" ? "write" : "stream-write"} file '${request.path}'. Upstream error: ${String(error)}`,
      {
        cause: error,
        filepath: request.path,
        operation: "Write file",
        reason: CWSANDBOX_FILE_IO_FAILED,
        sandboxId: request.sandboxId,
      },
    );
  }
}

async function statFileSize(
  streamingClient: StreamExecClient,
  request: ReadStreamRequest,
  timeoutMs: number,
): Promise<number | undefined> {
  try {
    const session = await startExecSession(streamingClient, {
      command: ["/bin/sh", "-c", STAT_SCRIPT, "cwsandbox-stat", request.path],
      sandboxId: request.sandboxId,
      ...(request.container === undefined ? {} : { container: request.container }),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
      timeoutMs,
    });

    let stdout = "";
    let exitCode: number | undefined;
    for await (const frame of session.frames) {
      if (frame.type === "error") {
        return undefined;
      }
      if (frame.type === "stdout") {
        stdout += new TextDecoder().decode(frame.data);
      } else if (frame.type === "exit") {
        exitCode = frame.exitCode;
      }
    }
    if (exitCode !== 0) {
      return undefined;
    }
    const value = Number.parseInt(stdout.trim(), 10);
    if (!Number.isFinite(value) || value < 0) {
      return undefined;
    }
    return value;
  } catch {
    return undefined;
  }
}

async function* iterateFileChunks(
  source: WriteStreamRequest["source"],
): AsyncGenerator<Uint8Array> {
  if (source instanceof Uint8Array) {
    for (let offset = 0; offset < source.byteLength; offset += STREAMING_WRITE_CHUNK_SIZE) {
      const end = Math.min(offset + STREAMING_WRITE_CHUNK_SIZE, source.byteLength);
      yield source.subarray(offset, end);
    }
    return;
  }

  if (isAsyncIterable(source)) {
    for await (const chunk of source) {
      yield* splitFileChunk(coerceChunk(chunk));
    }
    return;
  }

  for (const chunk of source) {
    yield* splitFileChunk(coerceChunk(chunk));
  }
}

function* splitFileChunk(chunk: Uint8Array): Generator<Uint8Array> {
  for (let offset = 0; offset < chunk.byteLength; offset += STREAMING_WRITE_CHUNK_SIZE) {
    yield chunk.subarray(offset, Math.min(offset + STREAMING_WRITE_CHUNK_SIZE, chunk.byteLength));
  }
}

function coerceChunk(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) {
    return chunk;
  }
  throw new CWSandboxValidationError("writeStream chunk must be a Uint8Array.");
}

function isAsyncIterable(value: object): value is AsyncIterable<Uint8Array> {
  return Symbol.asyncIterator in value;
}

function remainingMs(deadline: number | undefined): number | undefined {
  if (deadline === undefined) {
    return undefined;
  }
  return Math.max(0, deadline - Date.now());
}

function throwIfReadTimedOut(deadline: number | undefined, sandboxId: string): void {
  const remaining = remainingMs(deadline);
  if (remaining !== undefined && remaining <= 0) {
    throw new CWSandboxTimeoutError("Read file timed out.", {
      operation: "Read file",
      sandboxId,
    });
  }
}

function remapReadFileTimeout(error: unknown, sandboxId: string): Error {
  if (error instanceof CWSandboxTimeoutError) {
    if (error.operation === "Read file") {
      return error;
    }
    return new CWSandboxTimeoutError(error.message, {
      cause: error,
      operation: "Read file",
      sandboxId,
    });
  }
  if (error instanceof Error) {
    return error;
  }
  return new CWSandboxTransportError("Read file failed.", {
    cause: error,
    operation: "Read file",
    sandboxId,
    transport: "grpc",
  });
}

function throwReadStreamFailure(
  signal: AbortSignal | undefined,
  error: unknown,
  sandboxId: string,
): never {
  signal?.throwIfAborted();
  throw remapReadFileTimeout(error, sandboxId);
}

function appendCappedStderr(chunks: Uint8Array[], usedBytes: number, data: Uint8Array): number {
  if (usedBytes >= STREAMING_READ_STDERR_CAP_BYTES) {
    return usedBytes;
  }
  const room = STREAMING_READ_STDERR_CAP_BYTES - usedBytes;
  const slice = data.byteLength <= room ? data : data.subarray(0, room);
  chunks.push(slice.slice());
  return usedBytes + slice.byteLength;
}

function decodeStderr(chunks: readonly Uint8Array[]): string {
  if (chunks.length === 0) {
    return "";
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}

function mapReadStreamExit(
  sandboxId: string,
  path: string,
  exitCode: number,
  stderr: string,
): CWSandboxFileError {
  const detail = stderr.trim() || `stream-read command exited with status ${exitCode}`;
  if (exitCode === 2) {
    return new CWSandboxFileError(
      `File operation failed (${CWSANDBOX_FILE_NOT_FOUND}): ${detail}`,
      {
        filepath: path,
        operation: "Read file",
        reason: CWSANDBOX_FILE_NOT_FOUND,
        sandboxId,
      },
    );
  }
  if (exitCode === 3) {
    return new CWSandboxFileError(
      `File operation failed (${CWSANDBOX_FILE_IS_DIRECTORY}): ${detail}`,
      {
        filepath: path,
        operation: "Read file",
        reason: CWSANDBOX_FILE_IS_DIRECTORY,
        sandboxId,
      },
    );
  }
  return new CWSandboxFileError(`Failed to stream-read file '${path}': ${detail}`, {
    filepath: path,
    operation: "Read file",
    reason: CWSANDBOX_FILE_IO_FAILED,
    sandboxId,
  });
}

function verifyNoTruncation(
  sandboxId: string,
  path: string,
  delivered: number,
  expected: number | undefined,
): void {
  if (expected === undefined || expected === 0 || expected < TRUNCATION_CHECK_MIN_BYTES) {
    return;
  }
  if (delivered >= expected) {
    return;
  }

  throw new CWSandboxFileError(
    `readStream of '${path}' was truncated: got ${delivered} of ${expected} bytes. ` +
      "Use readStream and drain it promptly, or read the file in smaller parts.",
    {
      filepath: path,
      metadata: {
        bytes_delivered: String(delivered),
        filepath: path,
        operation: "read_file_streaming",
        size_bytes: String(expected),
      },
      operation: "Read file",
      reason: CWSANDBOX_FILE_TRUNCATED,
      sandboxId,
    },
  );
}
