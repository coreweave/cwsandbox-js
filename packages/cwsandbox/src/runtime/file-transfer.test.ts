// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import {
  CWSandboxFileError,
  CWSandboxResourceExhaustedError,
  CWSandboxTransportError,
  CWSandboxValidationError,
} from "../errors.js";
import {
  CWSANDBOX_ERROR_DOMAIN,
  CWSANDBOX_FILE_TOO_LARGE,
  CWSANDBOX_RUNNER_OVERLOADED,
} from "../internal/error-info.js";
import {
  DEFAULT_FILE_OPERATION_CAP_BYTES,
  MAX_AUTO_FALLBACK_BYTES,
} from "../internal/file-limits.js";
import type { FileAdapter, WriteStreamRequest } from "../transport/file-adapter.js";
import { FileTransfer } from "./file-transfer.js";

describe("FileTransfer", () => {
  it("routes small writes through unary adapter.write", async () => {
    const writes: Uint8Array[] = [];
    const adapter = createFakeAdapter({
      write: async (request) => {
        writes.push(request.content);
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await transfer.writeSingle("/tmp/a.bin", new Uint8Array([1, 2, 3]), {});

    expect(writes).toEqual([new Uint8Array([1, 2, 3])]);
  });

  it("uses atomic writeStream when size exceeds the unary cap", async () => {
    const streamRequests: WriteStreamRequest[] = [];
    const adapter = createFakeAdapter({
      writeStream: async (request) => {
        streamRequests.push(request);
      },
    });
    const transfer = new FileTransfer("sbx", adapter);
    const bytes = new Uint8Array(DEFAULT_FILE_OPERATION_CAP_BYTES + 1);

    await transfer.writeSingle("/tmp/large.bin", bytes, {});

    expect(streamRequests).toHaveLength(1);
    expect(streamRequests[0]?.mode).toBe("atomic");
    expect(streamRequests[0]?.expectedBytes).toBe(bytes.byteLength);
  });

  it("falls back to atomic writeStream on FILE_TOO_LARGE", async () => {
    const streamRequests: WriteStreamRequest[] = [];
    const adapter = createFakeAdapter({
      write: async () => {
        throw new CWSandboxTransportError("too large", {
          reason: CWSANDBOX_FILE_TOO_LARGE,
          metadata: { max_size_bytes: "1024" },
        });
      },
      writeStream: async (request) => {
        streamRequests.push(request);
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await transfer.writeSingle("/tmp/a.bin", new Uint8Array(512), {});

    expect(streamRequests[0]?.mode).toBe("atomic");
    expect(transfer.observedFileOpCapBytes).toBe(1024);
  });

  it("uses direct mode for writeStream", async () => {
    const streamRequests: WriteStreamRequest[] = [];
    const adapter = createFakeAdapter({
      writeStream: async (request) => {
        streamRequests.push(request);
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await transfer.writeStream("/tmp/a.bin", new Uint8Array([9]), {});

    expect(streamRequests[0]?.mode).toBe("direct");
  });

  it("rejects non-Uint8Array writeStream chunks with CWSandboxValidationError", async () => {
    const seen: unknown[] = [];
    const adapter = createFakeAdapter({
      writeStream: async (request) => {
        const source = request.source;
        if (Symbol.iterator in Object(source) && !(source instanceof Uint8Array)) {
          for (const chunk of source as Iterable<Uint8Array>) {
            seen.push(chunk);
          }
        }
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await expect(
      transfer.writeStream("/tmp/bad.bin", [123 as unknown as Uint8Array], {}),
    ).rejects.toBeInstanceOf(CWSandboxValidationError);
    expect(seen).toEqual([]);
  });

  it("forwards return() to the caller's async source while its next() is pending", async () => {
    let returned = false;
    const source: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<Uint8Array>>(() => {}),
        return: () => {
          returned = true;
          return Promise.resolve({ done: true as const, value: undefined });
        },
      }),
    };
    const adapter = createFakeAdapter({
      writeStream: async (request) => {
        const iterator = (request.source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
        void iterator.next();
        await iterator.return?.();
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await transfer.writeStream("/tmp/stalled.bin", source, {});

    expect(returned).toBe(true);
  });

  it("closes the caller's async source when a chunk is not a Uint8Array", async () => {
    let returned = false;
    const source: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.resolve({ done: false, value: 123 as unknown as Uint8Array }),
        return: () => {
          returned = true;
          return Promise.resolve({ done: true as const, value: undefined });
        },
      }),
    };
    const adapter = createFakeAdapter({
      writeStream: async (request) => {
        for await (const _chunk of request.source as AsyncIterable<Uint8Array>) {
          // Consume.
        }
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await expect(transfer.writeStream("/tmp/bad.bin", source, {})).rejects.toBeInstanceOf(
      CWSandboxValidationError,
    );
    expect(returned).toBe(true);
  });

  it("passes expectedSize into readStream on FILE_TOO_LARGE fallback", async () => {
    let captured: Parameters<FileAdapter["readStream"]>[0] | undefined;
    const adapter = createFakeAdapter({
      read: async () => {
        throw new CWSandboxTransportError("too large", {
          reason: CWSANDBOX_FILE_TOO_LARGE,
          metadata: { size_bytes: "10" },
        });
      },
      readStream: (request) => {
        captured = request;
        return (async function* () {
          yield new Uint8Array(10);
        })();
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await transfer.readSingle("/tmp/a.bin", {});
    expect(captured?.expectedSize).toBe(10);
  });

  it("rejects truncated fallback reads", async () => {
    const adapter = createFakeAdapter({
      read: async () => {
        throw new CWSandboxTransportError("too large", {
          reason: CWSANDBOX_FILE_TOO_LARGE,
          metadata: { size_bytes: "10" },
        });
      },
      readStream: () =>
        (async function* () {
          yield new Uint8Array([1, 2, 3]);
        })(),
    });
    const transfer = new FileTransfer("sbx", adapter);

    await expect(transfer.readSingle("/tmp/a.bin", {})).rejects.toBeInstanceOf(CWSandboxFileError);
  });

  it("stops and cancels an unknown-size fallback read at the auto-fallback ceiling", async () => {
    // Reuse one buffer so the fake stream passes the ceiling without allocating it.
    const chunk = new Uint8Array(16 * 1024 * 1024);
    let pulled = 0;
    let cancelled = false;
    const adapter = createFakeAdapter({
      read: async () => {
        throw new CWSandboxResourceExhaustedError("resource exhausted");
      },
      readStream: () =>
        (async function* () {
          try {
            for (let i = 0; i < MAX_AUTO_FALLBACK_BYTES / chunk.byteLength + 4; i += 1) {
              pulled += 1;
              yield chunk;
            }
          } finally {
            cancelled = true;
          }
        })(),
    });
    const transfer = new FileTransfer("sbx", adapter);

    const error = await transfer.readSingle("/tmp/huge.bin", {}).then(
      () => "resolved",
      (value: unknown) => value,
    );

    expect(error).toBeInstanceOf(CWSandboxFileError);
    expect(error).toMatchObject({
      filepath: "/tmp/huge.bin",
      message: expect.stringContaining("files.readStream()"),
      metadata: expect.objectContaining({
        bytes_delivered: String(MAX_AUTO_FALLBACK_BYTES + chunk.byteLength),
        max_size_bytes: String(MAX_AUTO_FALLBACK_BYTES),
      }),
      reason: CWSANDBOX_FILE_TOO_LARGE,
    });
    expect(pulled).toBe(MAX_AUTO_FALLBACK_BYTES / chunk.byteLength + 1);
    expect(cancelled).toBe(true);
  });

  it("allows an unknown-size fallback read of exactly the auto-fallback ceiling", async () => {
    const chunk = new Uint8Array(16 * 1024 * 1024);
    const adapter = createFakeAdapter({
      read: async () => {
        throw new CWSandboxResourceExhaustedError("resource exhausted");
      },
      readStream: () =>
        (async function* () {
          for (let i = 0; i < MAX_AUTO_FALLBACK_BYTES / chunk.byteLength; i += 1) {
            yield chunk;
          }
        })(),
    });
    const transfer = new FileTransfer("sbx", adapter);

    const result = await transfer.readSingle("/tmp/edge.bin", {});

    expect(result.byteLength).toBe(MAX_AUTO_FALLBACK_BYTES);
  });

  it("rethrows a trusted runner-overloaded read without the StreamExec fallback", async () => {
    const overloaded = new CWSandboxResourceExhaustedError("Read file failed: overloaded", {
      domain: CWSANDBOX_ERROR_DOMAIN,
      operation: "Read file",
      reason: CWSANDBOX_RUNNER_OVERLOADED,
      retryDelayMs: 1_000,
    });
    let streamed = 0;
    const adapter = createFakeAdapter({
      read: async () => {
        throw overloaded;
      },
      readStream: () => {
        streamed += 1;
        return emptyChunks();
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await expect(transfer.readSingle("/tmp/a.bin", {})).rejects.toBe(overloaded);
    expect(streamed).toBe(0);
  });

  it("keeps the StreamExec fallback for a bare RESOURCE_EXHAUSTED read", async () => {
    let streamed = 0;
    const adapter = createFakeAdapter({
      read: async () => {
        throw new CWSandboxResourceExhaustedError("Read file failed: exhausted", {
          operation: "Read file",
        });
      },
      readStream: () => {
        streamed += 1;
        return (async function* () {
          yield new Uint8Array([4, 2]);
        })();
      },
    });
    const transfer = new FileTransfer("sbx", adapter);

    await expect(transfer.readSingle("/tmp/a.bin", {})).resolves.toEqual(new Uint8Array([4, 2]));
    expect(streamed).toBe(1);
  });
});

function createFakeAdapter(overrides: Partial<FileAdapter> = {}): FileAdapter {
  return {
    read: overrides.read ?? (async () => ({ content: new Uint8Array() })),
    write: overrides.write ?? (async () => undefined),
    readStream: overrides.readStream ?? (() => emptyChunks()),
    writeStream: overrides.writeStream ?? (async () => undefined),
    runScript: overrides.runScript ?? (async () => ({ exitCode: 0, stderr: "", stdout: "" })),
  };
}

async function* emptyChunks(): AsyncIterable<Uint8Array> {
  // no chunks
}
