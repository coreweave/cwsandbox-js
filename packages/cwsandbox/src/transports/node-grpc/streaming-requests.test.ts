// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import type { ExecStreamRequest } from "./generated/coreweave/sandbox/v1/sandbox.js";
import {
  sendStreamingClose,
  sendStreamingInit,
  sendStreamingResize,
  sendStreamingShellInit,
  sendStreamingStdin,
  toStreamingCloseRequest,
  toStreamingInitRequest,
  toStreamingResizeRequest,
  toStreamingShellInitRequest,
  toStreamingStdinRequest,
  type StreamingRequestWriter,
} from "./streaming-requests.js";

describe("streaming request helpers", () => {
  it("maps streaming init requests", () => {
    expect(
      toStreamingInitRequest({
        command: ["printf", "it's ok"],
        cwd: "/workspace",
        sandboxId: "sandbox-123",
      }),
    ).toMatchObject({
      message: {
        init: {
          command: ["/bin/sh", "-lc", "cd '/workspace' && exec 'printf' 'it'\\''s ok'"],
          env: {},
          sandboxId: "sandbox-123",
          tty: false,
        },
        oneofKind: "init",
      },
    });
  });

  it("asks for no stdin unless stdin is requested", () => {
    const init = (stdin?: boolean) => {
      const request = toStreamingInitRequest({
        command: ["cat"],
        sandboxId: "sandbox-123",
        ...(stdin !== undefined ? { stdin } : {}),
      });
      return request.message.oneofKind === "init" ? request.message.init : undefined;
    };

    expect(init()?.stdin).toBe(false);
    expect(init(false)?.stdin).toBe(false);
    expect(init(true)).toBeDefined();
    expect(init(true)?.stdin).toBeUndefined();
  });

  it("maps TTY init and resize requests", () => {
    expect(
      toStreamingShellInitRequest({
        cols: 80,
        command: ["/bin/sh"],
        rows: 24,
        sandboxId: "sandbox-123",
      }),
    ).toMatchObject({
      message: {
        init: {
          command: ["/bin/sh"],
          env: {},
          sandboxId: "sandbox-123",
          tty: true,
          ttyHeight: 24,
          ttyWidth: 80,
        },
        oneofKind: "init",
      },
    });
    expect(toStreamingResizeRequest(120, 40)).toMatchObject({
      message: {
        oneofKind: "resize",
        resize: {
          height: 40,
          width: 120,
        },
      },
    });
  });

  it("maps stdin and close requests", () => {
    const data = new Uint8Array([1, 2, 3]);

    expect(toStreamingStdinRequest(data)).toMatchObject({
      message: {
        oneofKind: "stdin",
        stdin: data,
      },
    });
    expect(toStreamingCloseRequest()).toMatchObject({
      message: {
        close: {},
        oneofKind: "close",
      },
    });
  });

  it("sends init, stdin, and close messages in order", async () => {
    const writer = createTrackingWriter();
    const data = new Uint8Array([1, 2, 3]);

    await sendStreamingInit(writer, {
      command: ["cat"],
      sandboxId: "sandbox-123",
    });
    await sendStreamingStdin(writer, data);
    await sendStreamingClose(writer);
    await writer.complete();

    expect(writer.messages.map((message) => message.message.oneofKind)).toEqual([
      "init",
      "stdin",
      "close",
    ]);
    expect(writer.completeCalls).toBe(1);
  });

  it("sends TTY init and resize messages", async () => {
    const writer = createTrackingWriter();

    await sendStreamingShellInit(writer, {
      command: ["/bin/sh"],
      sandboxId: "sandbox-123",
    });
    await sendStreamingResize(writer, 120, 40);

    expect(writer.messages.map((message) => message.message.oneofKind)).toEqual(["init", "resize"]);
  });
});

function createTrackingWriter(): StreamingRequestWriter & {
  readonly completeCalls: number;
  readonly messages: ExecStreamRequest[];
} {
  const messages: ExecStreamRequest[] = [];
  let completeCalls = 0;

  return {
    get completeCalls() {
      return completeCalls;
    },
    messages,
    async complete() {
      completeCalls += 1;
    },
    async send(message) {
      messages.push(message);
    },
  };
}
