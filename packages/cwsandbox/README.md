<!--
SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
SPDX-License-Identifier: Apache-2.0
SPDX-PackageName: cwsandbox
-->

# CWSandbox JS

TypeScript SDK for CoreWeave Sandbox.

> This package is the stable Sandbox **v1** TypeScript SDK. Ecosystem adapters
> are developed in this monorepo and are intended to publish in lockstep after
> their initial releases. TanStack and ComputeSDK publishing is currently
> deferred; Vercel AI is planned.
>
> This package speaks Sandbox **v1**. Use `services`, `network.denyEgress` /
> `network.denyIngress`, `network.egress`, `runnerIds`, and `showTerminated`.
> Profiles, `ports`, and `includeStopped` are not part of this API. Use
> `runFromTemplate` / `withSandboxFromTemplate` for organization templates.
> Use `runFromFile` / `withSandboxFromFile` for Compose files.

For platform concepts and product guides, see the
[CoreWeave Sandbox documentation](https://docs.coreweave.com/products/coreweave-sandbox/client).

## Install And Prerequisites

This package supports Node.js `>=22` and ESM projects. CI specifically validates
Node.js 22 and 24 (LTS) plus Node.js 26 (Current). The matrix adds each new
Current release, retains active LTS releases, and removes versions at Node EOL.

```bash
npm install @coreweave/cwsandbox
```

Other package managers:

```bash
pnpm add @coreweave/cwsandbox
yarn add @coreweave/cwsandbox
```

Use an API key with the Node gRPC client:

```bash
export CWSANDBOX_API_KEY="..."
export CWSANDBOX_BASE_URL="https://api.cwsandbox.com" # Optional.
```

`CWSANDBOX_BASE_URL` defaults to `https://api.cwsandbox.com`. If `CWSANDBOX_API_KEY`
is missing or blank, `createSandboxClientFromEnv()` throws `CWSandboxConfigurationError`.

To authenticate through the W&B sandbox gateway, use the W&B wrapper subpath:

```bash
export WANDB_API_KEY="..."
export WANDB_ENTITY="my-team"      # Optional.
export WANDB_PROJECT="sandbox"     # Optional.
export WANDB_SANDBOX_BASE_URL="..." # Optional gateway override.
```

```ts
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/wandb";

const client = createSandboxClientFromEnv();
```

W&B auth resolves credentials in order: explicit `apiKey`, `WANDB_API_KEY`, then
the password for `api.wandb.ai` or `wandb.ai` in `~/.netrc`. The W&B wrapper sends
`x-wandb-api-key`, `x-cwsandbox-client-version`, `x-wandb-sdk-version`, optional
entity/project headers, and `x-sandbox-integration: js-sdk` to the sandbox gateway.
Both version headers use this package's version for now.

To supply your own credentials, pass `auth` to the Node `createSandboxClient()` instead
of `apiKey`. `auth` is either a static headers object or a strategy whose `headers()`
method the client calls before every API request, so it can return a refreshed token:

```ts
import { readFile } from "node:fs/promises";

import type { SandboxAuthStrategy } from "@coreweave/cwsandbox";
import { apiKeyAuth, createSandboxClient } from "@coreweave/cwsandbox/node";

// Re-read a mounted secret on each request so a rotated key is picked up.
const auth: SandboxAuthStrategy = {
  async headers() {
    return apiKeyAuth(await readFile("/var/run/secrets/cwsandbox/api-key", "utf8"));
  },
};

const client = createSandboxClient({ auth });
```

`apiKeyAuth(apiKey)` returns the `authorization: Bearer ...` header that `apiKey` and
`createSandboxClientFromEnv()` send, and `toWandbMetadata()` from
`@coreweave/cwsandbox/wandb` returns the W&B headers, so either can be passed as `auth`
or returned from a strategy. Pass `apiKey` or `auth`, not both. Auth applies to the
whole client; it cannot be changed per call. `headers()` runs before each request,
including each stream and each direct-connection credential request, so cache inside it
if fetching a token is slow. If `headers()` throws, rejects, or returns anything other
than an object of strings, that request fails with `CWSandboxAuthenticationError` and is
not sent. Direct sandbox connections authenticate with their own client certificate and
never send these headers.

## Entrypoints

The root package is transport-neutral and contains public types, errors, and client interfaces:

```ts
import { DEFAULT_KEEP_ALIVE_COMMAND } from "@coreweave/cwsandbox";
import type { SandboxClient } from "@coreweave/cwsandbox";
```

Node gRPC helpers live under the Node entrypoint:

```ts
import { DEFAULT_CONTAINER_IMAGE } from "@coreweave/cwsandbox/node";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";
```

`createSandboxClientFromEnv()` reads `CWSANDBOX_API_KEY` and optional `CWSANDBOX_BASE_URL`.
`DEFAULT_KEEP_ALIVE_COMMAND` keeps a sandbox available for multiple operations and exits cleanly when stopped; `client.create()` uses it by default.
When `containerImage` is omitted, the Node transport uses `DEFAULT_CONTAINER_IMAGE` (`python:3.11`).

The W&B wrapper subpath exposes W&B-native factory names:

```ts
import { createSandboxClient } from "@coreweave/cwsandbox/wandb";

const client = createSandboxClient({
  apiKey: "...",
  entity: "my-team",
  project: "sandbox",
});
```

This subpath is intentionally a lightweight proof point for W&B gateway auth. A
future W&B SDK wrapper can resolve logged-in W&B credentials automatically and add
W&B Serverless policy guardrails. For now, avoid runner/profile placement
overrides, GPU resource requests, and unsupported egress modes when using the W&B
gateway path.

## Adapter Packages

Additional ecosystem adapters are sibling workspace packages in this monorepo so
they can carry their own peer dependencies and compatibility tests.

- `@coreweave/cwsandbox-tanstack` adapts this SDK to TanStack AI's
  `SandboxProvider` contract for `defineSandbox(...)` / `withSandbox(...)`
  workflows (same lockstep version; private until its fast-follow publish).
- `@coreweave/cwsandbox-computesdk` adapts this SDK to ComputeSDK's
  `defineProvider` contract via the `coreweave(...)` factory (same lockstep
  version; public package metadata, npm publish deferred).

## Examples

Runnable recipes live under [`examples/`](../../examples/). See
[`examples/README.md`](../../examples/README.md) for the full gallery (SDK scripts
in `examples/sdk/`, plus Weave and TanStack integrations) and the local list of
Python examples not yet matched in JS.

Quick start:

```bash
pnpm --dir examples/sdk quick-start
```

Typecheck the SDK recipe package without creating a live sandbox:

```bash
pnpm --dir examples/sdk typecheck
```

Integration examples:

```bash
pnpm --dir examples/weave start
pnpm --dir examples/tanstack start
pnpm --dir examples/weave typecheck
pnpm --dir examples/tanstack typecheck
```

## API Map

- Construct clients only through the Node/W&B factories (`createSandboxClient`,
  `createSandboxClientFromEnv`). Direct construction and transport replacement are not
  supported public APIs.
- `SandboxClient` creates, reconnects, lists, and deletes sandboxes.
  `client.purge({ tags })` stops every matching sandbox in one call.
- `createSandboxClientFromEnv()` in `@coreweave/cwsandbox/node` wires the Node gRPC transport from environment variables.
- `client.withSandbox(callback, options)` runs short-lived work in a ready sandbox with automatic cleanup.
- `client.create(options)` starts a long-lived ready sandbox you manage explicitly.
- `client.run(command, options)` starts a sandbox with a custom main process.
- `sandbox.commands.run(...)` buffers command output.
- `sandbox.commands.start(...)` streams command output and optionally accepts stdin.
- `sandbox.files.*` reads and writes sandbox files (`readStream` / `writeStream` for incremental transfers, `uploadDirectory` for local directory trees).
- `sandbox.logs.*` reads or streams the sandbox main process logs.
- `create({ containers })` runs a primary plus sidecars; pass `container` to exec, shell,
  logs, and file calls to target a non-primary container.
- `sandbox.wait(...)`, `sandbox.stop(...)`, and `sandbox.delete(...)` manage lifecycle.
  `stop()` requests shutdown and waits until the sandbox is terminal; use
  `wait({ targetStatus: "terminal" })` to observe completion without sending Stop.
- `sandbox.snapshot()` archives the scratch volume and waits until READY (default 600s).
  `sandbox.stop({ snapshotOnStop: true })` snapshots every scratch volume as it stops.
  Snapshots outlive sandbox stop/delete; `client.deleteSnapshot(id, { missingOk: true })`
  removes them. `client.getSnapshotBucketConfig` / `setSnapshotBucketConfig` read and
  set the organization's snapshot bucket.
- `sandbox.updateNetwork(network)` changes a running sandbox's network rules.
  `client.createNetworkConfig` / `getNetworkConfig` / `listNetworkConfigs` /
  `updateNetworkConfig` / `deleteNetworkConfig` manage reusable NetworkConfigs.
- `sandbox.getBuildLogs(service)` returns a short-lived link to the log of a Compose service
  build that failed; `text()` downloads it.
- `client.createVolume` / `getVolume` / `listVolumes` / `updateVolume` / `validateVolume` /
  `deleteVolume` / `waitUntilVolumeReady` manage Volumes; mount one with
  `volumes: [{ name, volumeId, mountPath }]`.
- `client.listRunners` / `getRunner` list the runners your organization can use and their
  capabilities.

## Direct sandbox connections

Exec, shell, log, and file operations prefer a sandbox-scoped direct mTLS
connection to the runner by default. Sandbox creation, inspection, snapshots,
stop, and delete always use the CoreWeave Sandbox API.

```ts
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";

const client = createSandboxClientFromEnv();
const sandbox = await client.create({ dataPlaneMode: "auto" });

try {
  const result = await sandbox.commands.run(["python", "-c", "print('direct when available')"]);
  console.log(result.stdout);
} finally {
  await sandbox.stop();
}
```

`dataPlaneMode` supports:

- `"auto"` (default): try direct for up to one second, then use the gateway.
- `"direct"`: require direct mTLS and return an unavailable error if it cannot
  be established.
- `"gateway"`: route all data operations through the gateway.

Set a client-wide default with
`createSandboxClient({ apiKey, dataPlaneMode: "gateway" })`, or set the mode on
`create`, `run`, `runFromTemplate`, `runFromFile`, `fromId`, or `listSandboxes`. Per-sandbox
options override the client default. Direct credentials are requested lazily,
kept in memory, scoped to one sandbox and operation, and expire with the
server-issued certificate. Direct calls do not send the API bearer token.

## Quickstart

Prefer `withSandbox()` for short-lived work. It starts a sandbox, passes it to your callback, and stops it when the callback finishes.

```ts
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";

const client = createSandboxClientFromEnv();

const result = await client.withSandbox(async (sandbox) => {
  return sandbox.commands.run(["python", "-c", "print('hello from cwsandbox-js')"]);
});

console.log(result.stdout);
```

Use `create()` directly when you need to keep a sandbox across multiple operations:

```ts
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";

const client = createSandboxClientFromEnv();
const sandbox = await client.create();

try {
  const result = await sandbox.commands.run(["python", "-c", "print('hello')"]);
  console.log(result.stdout);
} finally {
  // Resolves after Stop RPC and the sandbox reaches completed/failed/terminated.
  await sandbox.stop();
}
```

`await sandbox.stop()` is Stop-then-wait: it sends the Stop RPC (unless the sandbox is
already `terminating` or terminal), then polls until a terminal status. Concurrent or
repeated `stop()` calls on the same handle share one in-flight operation. Per-call
`signal` / `timeoutMs` only bound that waiter’s await; they do not cancel shared shutdown
work for other waiters, and aborting does not undo a Stop that already succeeded.

After a successful Stop, a brief `NotFound` race is retried (~2s). If terminal status is
still unobservable, `stop()` throws `CWSandboxTerminalStateUnavailableError`.

`stop()`'s status check and its Stop RPC each retry a transient `UNAVAILABLE` that carries
a server `RetryInfo` delay of at most 10s: up to 3 calls per step, so up to 6 calls and
about 48s of backoff before polling starts. These shared steps get no deadline, and a
waiter's `timeoutMs` / `signal` still only bound that waiter. If a retried Stop finds the
sandbox gone, it is already stopped: `stop()` resolves with `status` `terminated` and
does not poll. If the status check or the Stop RPC still fails, nothing was stopped, so
the handle drops that attempt and a later `stop()` sends a new one. Once the server has
accepted the Stop, a later failure (while polling for a terminal status) is cached on the
handle; retry with a fresh handle from `client.fromId()` or use `delete()`.

To watch an already-stopping sandbox without sending Stop:

```ts
await sandbox.wait({ targetStatus: "terminal", timeoutMs: 60_000 });
console.log(sandbox.status); // completed | failed | terminated
console.log(sandbox.exitCode); // PID-1 exit code when the backend observed it
```

`wait()` still defaults to a 60s timeout (including `targetStatus: "terminal"`).
`stop()`’s shared wait is unbounded unless a waiter passes `timeoutMs`.

Default wait-until-running (`wait()` / `create`/`run` with `waitUntilRunning: true`)
treats `paused` as ready (same as `running`). If the sandbox reaches `completed`
during startup, wait resolves successfully. `failed` and `terminated` raise
`CWSandboxFailedError` and `CWSandboxTerminatedError`. A `terminating` status is
polled through until a real terminal outcome. Explicit `targetStatus` values:
`paused` and `completed` stay exact-match; `terminal` still means any terminal
status (`completed` / `failed` / `terminated`).

Status polling uses an internal backoff (about 200ms toward 2s). For sandboxes
this client created, poll sleeps are capped at 500ms while the sandbox is
`pending` or `creating` during the first 15s after the create request; adopted
sandboxes (`fromId`, `list`), server retry hints and `stop()`'s terminal wait keep
the normal schedule. Transient Get failures (`unavailable`, request deadline,
`resource_exhausted`) are retried within an internal ~30s budget; the wait’s absolute `timeoutMs` deadline also clamps that
burst so retries cannot overrun the waiter. `NOT_FOUND` is not retried on
observe-only waits. When the server includes AIP-193 `RetryInfo`, the SDK honors
`retryDelayMs` (capped at 10s). If wait observes `completed` without `exitCode`, it
makes up to two short extra Gets (~2s apart) so a late runner stamp can land;
client `stop()` skips that window because gateway-initiated stops never stamp a
code. Poll pacing and retry budget are not public options — bound waits with
`timeoutMs` / `signal` / `targetStatus` (the former fixed `intervalMs` wait option
is removed in beta; Python has no wait poll-interval knob either).

Create helpers (`create`, `run`, `runFromTemplate`, `runFromFile`) accept
`createRetryBudgetMs`, defaulting to `0` (disabled). With a positive budget, the
Node transport retries only definite runner capacity or overload rejections,
using the same request body and ID. It honors server retry hints (capped at 10s)
or uses jittered backoff. Quota, authentication, and ambiguous transport failures
are not retried. The budget starts at the first capacity rejection; `timeoutMs`,
when supplied, also bounds the complete create RPC sequence. Readiness waiting
keeps its separate timeout.

```ts
const sandbox = await client.create({ createRetryBudgetMs: 60_000 });
```

Modern runtimes can also use explicit resource management:

```ts
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";

const client = createSandboxClientFromEnv();
await using sandbox = await client.create();
const result = await sandbox.commands.run(["python", "-c", "print('hello')"]);
console.log(result.stdout);
```

`client.create()`, `client.run(...)`, `client.runFromTemplate(...)`, `client.runFromFile(...)`,
`client.withSandbox(...)`, `client.withSandboxFromTemplate(...)`, and
`client.withSandboxFromFile(...)` wait for the sandbox to reach
`running` by default, so the returned sandbox is safe for exec, file, and log operations. This is
sandbox lifecycle readiness, not application readiness: if your main process starts an HTTP server
or performs setup, wait for that app-specific condition with commands, logs, files, or services.

If the backend accepts the start request but the readiness wait rejects (the sandbox fails, for
example on an image pull error, `timeoutMs` elapses, or the caller's `signal` aborts), these
helpers best-effort stop the sandbox and rethrow the original readiness error. A cleanup failure
never replaces that error. Cleanup does not use the caller's `signal`, by design, so an abort or
timeout rejection can arrive up to about 30 seconds later while the stop runs.

Pass `waitUntilRunning: false` when you need a handle immediately after the backend accepts the
start request:

```ts
const sandbox = await client.create({ waitUntilRunning: false });
await sandbox.wait({ timeoutMs: 30_000 });
```

Use `run()` when the sandbox main process matters, for example to stream logs from PID 1:

```ts
const sandbox = await client.run(["python", "-m", "http.server", "8000"], {
  services: [{ port: 8000 }],
});
```

## Commands

`sandbox.commands.run()` executes a command and returns buffered stdout/stderr plus an exit code.
`sandbox.exec()` is a direct alias.

```ts
const result = await sandbox.commands.run(["python", "-c", "print('ok')"]);

if (result.exitCode !== 0) {
  console.error(result.stderr);
}
```

Use `cwd` for a working directory:

```ts
await sandbox.commands.run(["pwd"], { cwd: "/tmp" });
```

Use `commands.start()` when you need to stream output while a command is running:

```ts
const process = await sandbox.commands.start(["pytest", "-q"], {
  cwd: "/workspace",
});

for await (const chunk of process.stdout) {
  console.log(chunk);
}

const result = await process.wait();
console.log(process.status);
console.log(result.exitCode);
console.log(result.ok);
```

`commands.start()` is text-oriented (`stdout` / `stderr` are string streams). For
binary file transfers, use `files.readStream` / `files.writeStream` instead of
command stdout.

`process.poll()` returns `undefined` while the command is still running, then the exit code after completion. `process.exitCode` is also populated after the command exits.
`process.wait({ timeoutMs, signal })` can bound how long you wait locally without changing the running command.

Enable `stdin` when the command needs input. Currently, without it, the command's stdin stays open, so a command that reads stdin waits until its timeout. To give such a command EOF instead, run it through a shell and append `</dev/null`, for example `["/bin/sh", "-c", "my-tool </dev/null"]`. With `{ stdin: true }`, TypeScript returns a process with a non-optional `stdin` writer:

```ts
const process = await sandbox.commands.start(["cat"], {
  stdin: true,
});

await process.stdin.writeln("hello");
await process.stdin.close(); // Sends EOF to the process.

const result = await process.wait();
console.log(result.stdout);
```

### Interactive Shell

Use `sandbox.shell()` for TTY sessions that need terminal semantics such as ANSI
escape sequences, shell prompts, and resize events. TTY output is raw bytes with
stdout and stderr merged, so decode it only when you want text:

```ts
const terminal = await sandbox.shell({
  command: ["/bin/sh"],
  cols: 80,
  rows: 24,
});

const output = (async () => {
  for await (const chunk of terminal.output) {
    process.stdout.write(chunk);
  }
})();

await terminal.stdin.writeln("echo hello from tty");
await terminal.resize(120, 40);
await terminal.stdin.writeln("exit 0");
await terminal.stdin.close();

const result = await terminal.wait();
await output;
console.log(result.exitCode);
```

The default shell command is `["/bin/bash"]`. Command resume is not part of the
initial shell API.

`wait()` returns accumulated output plus convenience result helpers:

```ts
const result = await sandbox.commands.run(["python", "-c", "import sys; sys.exit(1)"]);

if (result.failed) {
  console.error(result.stderr);
}
```

Use `check: true` when non-zero process exits should throw `CWSandboxExecutionError`.
The error includes the full `ProcessResult`:

```ts
import { CWSandboxExecutionError } from "@coreweave/cwsandbox";

try {
  await sandbox.commands.run(["pytest", "-q"], { check: true });
} catch (error) {
  if (error instanceof CWSandboxExecutionError && error.result !== undefined) {
    console.error(error.result.exitCode);
    console.error(error.result.stderr);
  } else {
    throw error;
  }
}
```

Use `bufferedMaxKiB` with `commands.start()` to cap the final accumulated `stdout` / `stderr` stored on the result. Live streamed chunks are still delivered as they arrive:

```ts
const process = await sandbox.commands.start(["pytest", "-q"], {
  bufferedMaxKiB: 1024,
});
```

`ProcessResult` also includes `stdoutBytes`, `stderrBytes`, numeric `stdoutBytesProduced` / `stderrBytesProduced`, and truncation booleans. Streaming chunks are text chunks, not guaranteed lines. `stdout` and `stderr` are single-consumer async iterables; consume them while the command runs if you need every live chunk. `wait()` remains reliable even when streams are not consumed. Non-zero process exits resolve through `wait()` with an exit code by default, or throw `CWSandboxExecutionError` when the command was started with `check: true`; transport failures always throw SDK errors.

`process.cancel()` cancels the client-side streaming call. It is not named `kill()` because the current streaming protocol does not expose a remote process signal contract. TTY and command resume are future features.

## Logs

The logs namespace streams stdout/stderr from the sandbox main command passed to `client.run()`. Output from `commands.run()` and `commands.start()` is not included in sandbox logs.

```ts
const lines = await sandbox.logs.read({ tailLines: 100 });
console.log(lines.join(""));
```

Follow logs like `tail -f` and close the stream when you are done:

```ts
const logs = await sandbox.logs.stream({ follow: true, tailLines: 10 });

try {
  for await (const line of logs) {
    process.stdout.write(line);
    if (line.includes("READY")) {
      await logs.close();
    }
  }
} finally {
  await logs.close();
}
```

Use `sinceTime` and `timestamps` for bounded reads:

```ts
const recent = await sandbox.logs.read({
  sinceTime: new Date(Date.now() - 60_000),
  timestamps: true,
});
```

Advanced log APIs expose cursor metadata and raw backend chunks:

```ts
for await (const entry of await sandbox.logs.streamEntries({ follow: true })) {
  console.log(entry.offset, entry.line);
}

for await (const chunk of await sandbox.logs.streamRaw({ tailLines: 1 })) {
  console.log(chunk.data.byteLength, chunk.text);
}
```

Resume is explicit and caller-controlled:

```ts
const resumed = await sandbox.logs.stream({
  follow: true,
  resume: { offset: "128", sessionId: "session-123" },
});

await resumed.cancel();
```

The default keep-alive command is silent. Log streams are line-oriented; `streamRaw()` is available when you need exact backend chunk boundaries. A raw chunk's `text` decodes that chunk alone, so a character split across chunks shows as U+FFFD there; decode `data` with one streaming `TextDecoder` to keep it.

## Files

The files namespace supports string and `Uint8Array` content.

```ts
await sandbox.files.write("/tmp/hello.txt", "hello");

const text = await sandbox.files.readText("/tmp/hello.txt");
const bytes = await sandbox.files.read("/tmp/hello.txt");
```

### Buffered vs streaming

| API                                      | Shape                                | Best for                                                |
| ---------------------------------------- | ------------------------------------ | ------------------------------------------------------- |
| `files.read` / `files.write`             | Fully buffered `Uint8Array` / string | Small–medium files                                      |
| Auto StreamExec fallback (#9)            | Still buffered end-to-end            | Mid-size unary overflow up to ~256 MiB                  |
| `files.readStream` / `files.writeStream` | Incremental `Uint8Array` chunks      | Large files; escape hatch past the 256 MiB buffered cap |

Payloads up to roughly 32 MiB use unary file RPCs. Larger payloads (up to
256 MiB) automatically fall back to a single StreamExec (`sh` + `cat`) path,
matching the Python SDK. Writes above 256 MiB (and oversized reads that are not
auto-fallback candidates, or whose fallback passes 256 MiB) are refused on the
buffered APIs with `CWSandboxFileError` and reason `CWSANDBOX_FILE_TOO_LARGE` — use
`writeStream` / `readStream` instead. The buffered StreamExec auto-fallback can
still OOM (exit 137) on larger mid-size payloads today — the same environmental
limit as Python; incremental streaming avoids accumulating the full payload in
the SDK.

```ts
// Incremental write: bare buffer is sliced into 64 KiB chunks, or pass an iterable.
await sandbox.files.writeStream("/tmp/big.bin", new Uint8Array(1024));

await sandbox.files.writeStream("/tmp/chunks.bin", [
  new Uint8Array([1, 2]),
  new Uint8Array([3, 4]),
]);

// Incremental read: drain promptly into a fast local sink (avoid slow work here).
let total = 0;
for await (const chunk of sandbox.files.readStream("/tmp/big.bin")) {
  total += chunk.byteLength;
}
console.log(total);
```

Notes for streaming:

- Mid-failure or `signal` abort on `writeStream` may leave a **partial remote file**.
- Early stop / abort on `readStream` best-effort cancels the StreamExec process.
- `readStream({ timeoutMs })` is one wall-clock across the integrity `stat` and
  the file transfer. The clock starts when iteration begins. Omit `timeoutMs`
  for an unbounded transfer (`stat` is still capped internally at 10s).
- Slow work inside the read loop can trip `CWSandboxStreamBackpressureError`
  (`STREAM_BACKPRESSURE`); drain first, process afterward.
- Bad iterable chunks (not `Uint8Array`) throw `CWSandboxValidationError`.

The buffered methods also accept batch inputs:

```ts
await sandbox.files.write({
  "/tmp/a.txt": "hello",
  "/tmp/b.bin": new Uint8Array([1, 2, 3]),
});

const texts = await sandbox.files.readText(["/tmp/a.txt"]);
const files = await sandbox.files.read(["/tmp/b.bin"]);

console.log(texts["/tmp/a.txt"]);
console.log(files["/tmp/b.bin"]);
```

### Directory upload

`files.uploadDirectory` copies a local directory tree into the sandbox (Node.js
only). The contents land inside `remotePath`, which is created if missing;
remote files at the same paths are overwritten and other remote files are kept.

```ts
const result = await sandbox.files.uploadDirectory("./src", "/workspace/src", {
  exclude: ["node_modules", "*.log"],
  onProgress: ({ bytesDone, bytesTotal }) => console.log(`${bytesDone}/${bytesTotal}`),
});
console.log(result.files, result.archiveBytes, result.resumedBytes);
```

- The SDK streams a tar (gzip unless `compress: false`) in 32 MiB parts, checks
  each part's size and SHA256 in the sandbox and the whole archive before `tar`
  extracts it, and retries a failed part up to 3 times.
- Interrupted uploads resume: staged parts are kept under
  `remotePath/.cwsandbox-upload-<key>/`, and calling again on the unchanged tree
  sends only the missing parts (`resumedBytes`). Staging untouched for 24 hours
  is removed by later uploads into the same directory.
- `exclude` globs without `/` match any single name; globs with `/` match the
  path relative to the local directory. `.git` is included unless excluded.
- Symbolic links are uploaded as links. A link that is absolute or points
  outside the tree fails with stage `archive`; exclude it to upload the rest.
- Permission bits and mtimes are kept; ownership, setuid, setgid and sticky
  bits are not. Sockets, FIFOs and devices are listed in `result.skipped`.
- `timeoutMs` is an overall deadline (none by default).
- Failures throw `CWSandboxFileError` with `metadata.stage`: `archive`,
  `preflight` (missing tools in `metadata.missing_tools`), `transfer`, `verify`
  (`remotePath` unchanged) or `extract` (`remotePath` may be partly updated).
- Do not run two uploads into the same `remotePath` at once. Uploads of the
  same tree share one staging directory, which the first to finish removes, so
  the other fails with a misleading stage (for example `extract`, although it
  extracted nothing).
- The image needs `/bin/sh`, `tar`, `sha256sum`, `head`, `wc`, `cat`, `mv`,
  `rm`, `mkdir`, `touch` and, when compressing, `gzip`. The behavior matches the
  Python SDK's `Sandbox.upload_directory`.

## Start Options

### Mounted Files

Use record form for concise text or byte mounts:

```ts
const sandbox = await client.run(["python", "/workspace/main.py"], {
  mountedFiles: {
    "/workspace/main.py": "print('hello from mounted file')",
  },
});
```

Use array form when you prefer explicit objects:

```ts
await client.run(["python", "/workspace/main.py"], {
  mountedFiles: [
    {
      path: "/workspace/main.py",
      content: "print('hello')",
    },
  ],
});
```

### File-system snapshots

`fileSystemSnapshot` mounts one scratch volume named `workspace` at `mountPath`.
Snapshots archive that mount, not the whole container overlay.

```ts
const source = await client.create({
  fileSystemSnapshot: {
    mountPath: "/workspace",
    size: "10Gi",
  },
});

await source.exec(["sh", "-c", "echo hello > /workspace/data.txt"]);
const { snapshotId, sizeBytes, state, objectBucket } = await source.snapshot({ scope: "user" });
await source.delete({ missingOk: true });

const inspected = await client.getSnapshot(snapshotId);
const listed = await client.listSnapshots({ sourceSandboxId: source.sandboxId, scope: "user" });

const restored = await client.create({
  fileSystemSnapshot: {
    mountPath: "/workspace",
    restoreFromSnapshotId: snapshotId,
  },
});

const result = await restored.exec(["cat", "/workspace/data.txt"]);
console.log(
  result.stdout,
  sizeBytes,
  state,
  objectBucket,
  listed.length,
  inspected.scope,
  inspected.createUserId,
);

await restored.delete({ missingOk: true });
await client.deleteSnapshot(snapshotId, { missingOk: true });
```

Snapshots are shared with the tenant organization by default (`"tenant_org"`).
The sandbox owner can choose `"user"` to restrict restore to their identity.
New snapshots of a restored sandbox use the organization default unless you
choose `"user"` again. Keep the same scope when retrying a request ID.

Organization administrators can inspect and delete user snapshots for quota
management. Anyone using the same credentials shares the same identity. If you
provide your own storage bucket, apply the required bucket policy to protect
the archives.

`snapshot()` waits until READY or FAILED and returns the READY Get record
(`state`, `trigger`, optional `objectBucket` / timestamps), not only the ID.
Python `snapshot()` returns the ID; call `get_snapshot` there for the record.
The public default wait is 600s (plus 5s internal observation slack). Pass
`timeoutMs` to override the archive budget. Snapshots are not deleted when the
sandbox stops; call `deleteSnapshot`. Inspect without waiting with
`client.getSnapshot(snapshotId)` and `client.listSnapshots({ sourceSandboxId, scope, state })`.
Each record includes `scope` and `createUserId` when reported by the server.
`listSnapshots` collects every page. The server filters by `sourceSandboxId` and
`scope`. Omit `scope` to include all visible snapshots. The SDK filters `state` locally.

Snapshot creation retries transient failures for 30 seconds by default. Set
`retryBudgetMs` to extend this budget for first-use storage provisioning, or `0`
to disable retries. The archive deadline still bounds the retry sequence.
A create RPC deadline failure is not automatically retried. Keep the sandbox
alive after a failed snapshot so its data remains available for another attempt.
Supply the same `requestId` when reattempting the same snapshot after an ambiguous
failure; use a new ID for a new capture.

```ts
import { randomUUID } from "node:crypto";

import { isSnapshotError } from "@coreweave/cwsandbox";

const requestId = randomUUID(); // Retain this key if this capture must be retried.
try {
  const snapshot = await sandbox.snapshot({ requestId, retryBudgetMs: 120_000 });
  console.log(snapshot.snapshotId);
} catch (error) {
  if (isSnapshotError(error)) {
    console.error("Snapshot failed:", error.reason, error.message);
  }
  throw error;
}
```

Snapshots are written to an organization-wide bucket that CoreWeave manages unless an
admin sets the organization's own. `getSnapshotBucketConfig()` reads the setting;
`setSnapshotBucketConfig({ bucketName, region })` replaces it for everyone in the
organization (admin only), and `bucketName: ""` switches back to the managed bucket.

```ts
const bucket = await client.getSnapshotBucketConfig();
console.log(bucket.mode, bucket.effectiveBucketName); // "cw_managed" | "bring_your_own"
```

`isSnapshotError` recognizes snapshot-specific failures across existing error
classes; it does not mean a failure is retryable. Errors expose
`fileSystemSnapshotId` when the snapshot is known (from the poll, the
`getSnapshot` / `deleteSnapshot` argument, or the restore ID on create). That
includes the not-found, not-ready and not-supported errors, which keep their
general classes.

| Class                                      | Also an instance of         | When                                                                |
| ------------------------------------------ | --------------------------- | ------------------------------------------------------------------- |
| `CWSandboxSnapshotFailedError`             | `CWSandboxSnapshotError`    | The snapshot reached `failed`                                       |
| `CWSandboxSnapshotSizeExceededError`       | `CWSandboxSnapshotError`    | `CWSANDBOX_FSS_SIZE_EXCEEDED`                                       |
| `CWSandboxSnapshotQuotaExceededError`      | `CWSandboxSnapshotError`    | `CWSANDBOX_FSS_QUOTA_EXCEEDED`                                      |
| `CWSandboxSnapshotBucketMismatchError`     | `CWSandboxSnapshotError`    | `CWSANDBOX_FSS_BUCKET_MISMATCH`                                     |
| `CWSandboxSnapshotOnStopConflictError`     | `CWSandboxSnapshotError`    | `stop({ snapshotOnStop: true })` could not take the snapshot        |
| `CWSandboxSnapshotBucketProvisioningError` | `CWSandboxUnavailableError` | First-use storage is being provisioned                              |
| `CWSandboxSnapshotBackendThrottledError`   | `CWSandboxUnavailableError` | `CWSANDBOX_FSS_BACKEND_THROTTLED` or `CWSANDBOX_FSS_INFLIGHT_LIMIT` |
| `CWSandboxSnapshotWaitTimeoutError`        | `CWSandboxTimeoutError`     | The snapshot was not ready in time; it may still complete           |

`instanceof CWSandboxSnapshotError` matches only the terminal classes. The
provisioning, throttled and wait-timeout classes keep their unavailable or
timeout parent, so use `isSnapshotError` to match every snapshot failure.
Not-found, not-supported and not-ready snapshot failures keep their existing
classes and are recognized by `isSnapshotError` through their reason.
Authentication and generic transport errors retain their existing
classification.

`fileSystemSnapshot` and `volumes` cannot be used together. For a named mount
or more than one scratch, pass `volumes`. `snapshot()` cannot choose among
multiple scratches created in this process.

```ts
await client.create({
  volumes: [
    { name: "workspace", mountPath: "/workspace", size: "10Gi" },
    { name: "cache", mountPath: "/cache" },
  ],
});
```

To snapshot as part of shutdown, pass `snapshotOnStop: true` to `stop()`. The
server snapshots every scratch volume, then applies the grace period and stops
the sandbox. `stop()` waits for the snapshot to be READY (up to 600s), then for
the sandbox to stop, and the handle keeps the ID in `fileSystemSnapshotId`.

```ts
import { randomUUID } from "node:crypto";

await sandbox.stop({ snapshotOnStop: true, snapshotScope: "user", requestId: randomUUID() });
console.log(sandbox.fileSystemSnapshotId);
```

- `snapshotScope` applies to all scratch volumes and requires `snapshotOnStop: true`.
  Snapshot stops on the same handle must agree on visibility.
- `waitForSnapshot: false` skips the snapshot wait; check it with
  `client.getSnapshot(sandbox.fileSystemSnapshotId)`. A FAILED snapshot throws
  unless you skip the wait.
- `requestId` makes the request safe to repeat: a repeated stop with the same
  key returns the original snapshot instead of failing. `waitForSnapshot` and
  `requestId` are only valid with `snapshotOnStop: true`.
- The Stop RPC is not retried, since a retry cannot tell whether the first
  attempt took the snapshot. Its deadline is 600s plus the grace period plus
  35s. A snapshot stop that fails before the server accepts it (no scratch
  volumes, a refusal, a timeout or a lost connection) is not kept on the
  handle, so a later `stop()` sends a new request. After an ambiguous failure,
  look for the snapshot with `client.listSnapshots({ sourceSandboxId })`.
  Repeating the snapshot stop on the same handle with the same `requestId`
  also returns the original snapshot, as long as the handle has not seen the
  sandbox stopping since (for example through `inspect()`). A new handle from
  `client.fromId` sees it stopping and refuses. Once the server has accepted
  the stop, the handle keeps the result and rethrows a later failure, such as
  a FAILED snapshot.
- It never stops a sandbox without the snapshot. If the sandbox is already
  stopping, stopped, or missing (even with `missingOk: true`), or a plain
  `stop()` on the handle is in flight or was accepted, it throws
  `CWSandboxSnapshotOnStopConflictError`, a `CWSandboxSnapshotError`. A plain
  `stop()` while a snapshot stop is in flight joins it.
- A sandbox with no scratch volumes throws `CWSandboxSnapshotError` before any
  Stop RPC. Registered volumes are never snapshotted.

### Volumes

A Volume is org-level storage that outlives any sandbox and that several
sandboxes can mount at once. `createVolume` takes a required `source`:
`{ managed: {} }` provisions platform-managed storage (no bucket, credentials,
or runner pin needed), and `{ pvc: { runnerId, namespace, claimName } }`
registers an existing claim on one of your runners. The `volumeId` is a name
you choose (`^[a-z][a-z0-9-]{2,62}$`), unique in the organization, and it is
how you refer to the Volume afterwards. Create returns in `validating`, so wait
for `ready` before mounting.

```ts
await client.createVolume("team-data", {
  source: { managed: {} },
  description: "Shared training data",
});
const volume = await client.waitUntilVolumeReady("team-data");
console.log(volume.state, volume.locality, volume.source?.managed ? "managed" : "pvc");
```

Mount it by adding an entry with `volumeId` to `volumes`. In a mount entry,
`name` is the sandbox-local alias that containers reference, and `volumeId` is
the Volume itself. Names and mount paths must be unique across scratch and
registered entries. `subPath` mounts a relative path inside the Volume, and
`readOnly` mounts it read-only. Registered volumes are not scratches, so
`snapshot()` ignores them. Scratch-only fields (`size`, `restoreFromSnapshotId`)
on a registered entry, and `subPath` or `readOnly` on a scratch entry, are
rejected. `runFromTemplate` accepts registered entries in `volumes` too (with
`containerImage`).

```ts
const sandbox = await client.create({
  volumes: [
    { name: "workspace", mountPath: "/workspace" },
    { name: "data", volumeId: "team-data", mountPath: "/mnt/data" },
  ],
});
await sandbox.commands.run(["sh", "-c", "echo hello > /mnt/data/hello.txt"]);
await sandbox.stop();

const attached = await client.listAll({ volumeIds: ["team-data"] });
```

List, inspect, update the description, re-validate, or delete. Delete fails
with `CWSandboxVolumeInUseError` while the Volume is still in use; managed
storage and its data are removed once the delete is accepted.

```ts
const volumes = await client.listVolumes({ states: ["ready"] });
await client.updateVolume("team-data", { description: "Shared training data v2" });
await client.validateVolume("team-data");
await client.deleteVolume("team-data", { missingOk: true });
```

To register an existing PersistentVolumeClaim on one of your runners instead,
pass a `pvc` source. Sandboxes that mount it are scheduled on that runner.

```ts
await client.createVolume("claim-data", {
  source: { pvc: { runnerId: "[RUNNER-ID]", namespace: "ml", claimName: "data" } },
  readOnly: true,
});

const claim = await client.getVolume("claim-data");
if (claim.source && "pvc" in claim.source) {
  console.log(claim.source.pvc.runnerId);
}
```

`source` holds exactly one of `pvc` or `managed`; `{ source: { managed: {} } }` is
the same as omitting it.

### Object storage access

Mint temporary object-storage credentials for the sandbox at create time
(independent of snapshots):

```ts
await client.create({
  objectStorageAccess: {
    buckets: ["example-bucket"],
    permission: "read-write",
    objectPrefix: "tenants/org-abc/cache/",
  },
});
```

`objectPrefix` is optional. When set it must start alphanumeric, end with `/`,
and must not contain `..` or `//`.

### Resources

Flat CPU/memory resources map to guaranteed requests:

```ts
await client.run(["python"], {
  resources: {
    cpu: "2",
    memory: "4Gi",
  },
});
```

Use requests/limits for burstable CPU and memory:

```ts
await client.run(["python"], {
  resources: {
    requests: { cpu: "1", memory: "1Gi" },
    limits: { cpu: "4", memory: "8Gi" },
  },
});
```

Request GPUs with `gpu`. `count` is required. Select a model with `type` or a
minimum VRAM with `memoryGb` (not both), or omit both to accept any GPU. GPUs
are not a burst dimension, so with requests/limits `gpu` sits next to them, not
inside either side:

```ts
await client.run(["nvidia-smi", "-L"], {
  containerImage: "nvidia/cuda:12.4.1-base-ubuntu22.04",
  resources: {
    cpu: "2",
    memory: "8Gi",
    gpu: { count: 1 },
  },
});

await client.run(["python"], {
  resources: {
    requests: { cpu: "1", memory: "4Gi" },
    limits: { cpu: "4", memory: "8Gi" },
    gpu: { count: 1, memoryGb: 40 },
  },
});
```

The SDK validates the shape. GPU capacity, quota, and type availability are
checked by the server. `runFromFile` `defaultResources` does not accept GPU.

### Runtime class, working directory, and security context

`runtimeClass` pins the sandbox runtime class. The runner policy must allow the
value; a disallowed pin is rejected, never rewritten. Omit it to use the policy
default. `workingDir` sets the primary container's working directory. For both,
`""` means unset, as in the Python SDK. `securityContext` sets in-guest
privilege for the primary container, inside the sandbox isolation boundary; the
runner policy clamps which values are allowed. `seccompProfile` takes any
non-empty string; the backend documents `"RuntimeDefault"` and `"Unconfined"`.

```ts
await client.run(["python", "main.py"], {
  runtimeClass: "gvisor",
  workingDir: "/workspace",
  securityContext: {
    runAsUser: 1000,
    runAsGroup: 1000,
    capabilitiesDrop: ["NET_RAW"],
    seccompProfile: "RuntimeDefault",
  },
});
```

These options are not supported by `runFromFile` or `runFromTemplate`.

### Multiple Containers

`containers` runs several containers in one sandbox, in place of
`containerImage`, `environmentVariables`, `mountedFiles`, `resources`,
`secrets`, `imagePullCredentials`, `securityContext`, `workingDir`, and the
`run()` command. With more than one container, every
container needs a `name` and `resources`, and exactly one sets `primary: true`.
The primary owns the sandbox lifecycle. A container without `command` runs its
image entrypoint; `create()` adds no keep-alive command.

```ts
const sandbox = await client.create({
  containers: [
    {
      name: "main",
      image: "python:3.11",
      command: "sleep",
      args: ["infinity"],
      primary: true,
      resources: { cpu: "500m", memory: "512Mi" },
    },
    {
      name: "cache",
      image: "redis:7",
      resources: { cpu: "250m", memory: "256Mi" },
      volumeMounts: [{ volume: "shared", mountPath: "/shared" }],
    },
  ],
  // Sandbox-level volumes mount on the primary; other containers use volumeMounts.
  volumes: [{ name: "shared", mountPath: "/shared" }],
});

await sandbox.exec(["redis-cli", "ping"], { container: "cache" });
await sandbox.files.write("/shared/config.txt", "ready", { container: "cache" });
const cacheLogs = await sandbox.logs.read({ container: "cache" });
```

Exec, `commands.start`, `shell`, `logs.*`, and `files.*` accept `container`;
omit it (or pass an empty string) to target the primary. `sandbox.containers`
echoes the container spec with `primary` set on the primary, so it can be passed
back to `create({ containers })`. The exception is an engine sandbox
(`control === "container_engine"`), which echoes one image-less `cws-engine` row
that create rejects. Fields the SDK's `Container` type does not model are not
echoed, so a copy created from the list does not carry them. The names `cws-engine`, `dns-egress`,
`dns-egress-probe`, and `cw-object-store-agent*` are reserved.

### Tags

Tags are useful for discovery and cleanup:

```ts
const tags = ["project-demo", "purpose-smoke"] as const;

const sandbox = await client.create({ tags });
const listed = await client.list({ tags: ["project-demo"] });
```

Tags may contain letters, numbers, `.`, `_`, or `-`, must be 59 characters or fewer, and must end with a letter or number.

### Annotations

Annotations are non-sensitive infrastructure metadata for the sandbox pod:

```ts
await client.run(["python"], {
  annotations: {
    team: "platform",
    purpose: "smoke-test",
  },
});
```

Do not put secrets in annotations. Use `secrets` for store-backed injection.

### Display Names

`displayName` gives a sandbox a lookup name. `create`, `run`, `runFromTemplate`,
`runFromFile`, and the `withSandbox*` helpers accept it, and handles, `get()`, and list
results read it back:

```ts
import { CWSandboxNameInUseError } from "@coreweave/cwsandbox";

try {
  const sandbox = await client.create({ displayName: "build-agent-1" });
  console.log(sandbox.displayName);
} catch (error) {
  if (error instanceof CWSandboxNameInUseError) {
    console.error("Another active sandbox already uses that name.");
  } else {
    throw error;
  }
}
```

A name is unique among active sandboxes in the organization and becomes free again once
its sandbox is terminal. It is case-sensitive, at most 128 UTF-8 bytes, and cannot have
leading or trailing whitespace, `/`, `\`, `:`, control characters, or be a UUID. Names
cannot be changed after create. The SDK checks these rules before sending and throws
`CWSandboxValidationError`; the server is still the final judge.

### Request IDs

Pass `requestId` to `create`, `run`, or `withSandbox` to make an ambiguous create
error (for example a timeout or dropped connection) safe to retry: repeating the
same request with the same key returns the original sandbox instead of creating
another. The same key with different options fails with
`CWSANDBOX_REQUEST_ID_CONFLICT`. Without it, each call gets a fresh key. Save the
key before the first attempt if a restarted process may retry:

```ts
import { randomUUID } from "node:crypto";

const requestId = randomUUID(); // Persist this before calling create.
const sandbox = await client.create({ requestId, waitUntilRunning: false });
await sandbox.wait();
```

The key does not help after a readiness failure: the SDK may already have stopped
the sandbox, so a retry with the same key gets that stopped sandbox back. Use a
new key, or pass `waitUntilRunning: false` and call `wait()` yourself.

### Secrets

Pass secret-store references at create/run time. The gateway resolves them
server-side and injects the values as environment variables. The client never
sends secret values.

Field names match the Python SDK `Secret` (`store`, `name`, `field`, `env_var`),
with camelCase `envVar` for TypeScript. On the wire, `name` is sent as proto
`SecretMapping.path`. At most 50 secrets may be referenced per sandbox (Gateway
pre-resolve limit).

```ts
await client.create({
  secrets: [
    { store: "wandb-team-secrets", name: "HF_TOKEN" },
    {
      store: "wandb-team-secrets",
      name: "db-credentials",
      field: "password",
      envVar: "DB_PASS",
    },
  ],
});
```

- `store` must match a Gateway-registered secret store name for the organization.
  For W&B team secrets this is typically `wandb-team-secrets`.
- `name` is the secret id in that store (proto `path`).
- `field` is optional for structured secrets.
- `envVar` defaults to `name` when omitted.

For W&B-backed stores, authenticate through the W&B client path
(`@coreweave/cwsandbox/wandb`) so identity claims can resolve team secrets.
Create the secret in the W&B team Secret Manager first; registering the org
secret store on Gateway is a one-time admin step.

Do not put secret values in `environmentVariables`, annotations, or tags.

### Private images

Pass `imagePullCredentials` to pull a private `containerImage`. The gateway
resolves the credential from a secret store at create time. `field` optionally
selects a field within the secret, which must resolve to an object with
non-empty `username` and `password`.

```ts
await client.create({
  containerImage: "ghcr.io/example/private-image:latest",
  imagePullCredentials: {
    registry: "ghcr.io",
    store: "wandb-team-secrets",
    name: "ghcr-pull",
  },
});
```

`create` takes one entry for the primary image. `runFromFile` takes a list, one
per registry. `runFromTemplate` does not accept credentials.

### Network And Services

Internet egress follows the fleet policy default. Deny outbound or inbound
traffic with boolean flags. `denyIngress` only affects CUSTOM-visibility ports
and is a no-op when the sandbox has none — it does not hide a public HTTPS
endpoint:

```ts
await client.run(["python"], {
  network: {
    denyEgress: true,
  },
});

await client.run(["python"], {
  network: {
    denyIngress: true,
  },
});
```

`denyEgress: true` does not block DNS: the sandbox can still resolve names
through the platform resolver, which leaves a DNS exfiltration path. To lock a
sandbox down, also set `dnsEgress: "deny"`. `sandbox.effectiveDnsEgress`
confirms the applied mode:

```ts
const locked = await client.run(["python"], {
  network: {
    denyEgress: true,
    denyIngress: true,
    dnsEgress: "deny",
  },
});

console.log(locked.effectiveDnsEgress); // "deny"
```

Grant specific hostnames over HTTPS (TCP 443). A one-label wildcard
(`*.pypi.org`) does not include the apex (`pypi.org`); grant both when the
example needs PyPI. `"*"` is a policy ceiling, not a sandbox grant, and
`denyEgress: true` cannot combine with a non-empty `egress` list:

```ts
const sandbox = await client.run(["python"], {
  network: {
    egress: [{ dnsName: "pypi.org" }, { dnsName: "*.pypi.org" }],
  },
});

console.log(sandbox.dnsEgressNames);
console.log((await sandbox.inspect()).dnsEgressNames);
```

Other egress rules name an address range, other sandboxes, any destination,
or cluster workloads by label. Each rule sets exactly one of `dnsName`,
`cidr`, `tenant`, `any: true`, or `selector`, plus optional `ports` (omitted
means all ports; a `dnsName` rule is always TCP 443). A rule outside the
runner policy's allowed egress is rejected, never narrowed:

```ts
await client.run(["python"], {
  network: {
    egress: [
      { dnsName: "pypi.org" },
      { cidr: { cidr: "10.0.0.0/8", exceptCidrs: ["10.1.0.0/16"] }, ports: [{ port: 5432 }] },
      { tenant: "same_org", ports: [{ port: 8000, endPort: 8099 }] },
      { selector: { podLabels: { app: "db" } } },
    ],
  },
});
```

`effectiveEgress` and `effectiveIngress` echo the full rule sets in effect: the
declared rules, or the policy default when none were declared. Each rule sets
exactly one destination (`dnsName`, `cidr`, `tenant`, `any`, or `selector`; an
ingress rule uses `cidr`, `tenant`, or `any`) plus optional `ports`:

```ts
for (const rule of sandbox.effectiveEgress ?? []) {
  console.log(rule.dnsName ?? rule.cidr?.cidr ?? rule.tenant ?? rule.selector ?? "any");
}
```

Allow inbound traffic to CUSTOM-visibility services with `ingress` rules. Each
rule sets exactly one source (`cidr`, `tenant`, or `any: true`) and optional
`ports`; omitted ports mean every CUSTOM port. Rules are allow-only over a
default deny, and a rule outside the runner policy's allowed ingress is
rejected. `denyIngress: true` ignores the rules:

```ts
await client.run(["python", "-m", "http.server", "8000"], {
  services: [{ port: 8000, visibility: "custom" }],
  network: {
    ingress: [
      { cidr: { cidr: "203.0.113.0/24" }, ports: [{ port: 8000 }] },
      { tenant: "same_org" },
    ],
  },
});
```

Declare listen-only services, or request a public HTTPS assignment with
`endpoint: { kind: "https", auth: "open" | "share_token" }` and
`visibility: "public"`.
Optional `requestTimeoutSeconds` is the server-side HTTPS request clock (504
while the sandbox stays alive). Omit or `0` keeps the platform default (15s
on serverless). This is not `timeoutMs` on `client.run` / RPCs:

```ts
await client.run(["python", "-m", "http.server", "8000"], {
  services: [{ port: 8000 }],
});

const sandbox = await client.run(["python", "-m", "http.server", "8000"], {
  services: [
    {
      endpoint: { auth: "open", kind: "https", requestTimeoutSeconds: 120 },
      name: "http",
      port: 8000,
      visibility: "public",
    },
  ],
});

const info = await sandbox.inspect();
console.log(info.serviceUrls?.[0]?.url);
```

Use `auth: "share_token"` when the URL should require a platform credential.
Create returns `endpointShareToken` once; Get, list, and `fromId` omit it. A
live handle keeps a create-time token across `wait` / `inspect`. Send it as
`X-Sandbox-Share-Token` (query `?share_token=` is a fallback for clients that
cannot set headers). If create succeeds without both a URL and a token, delete
and recreate — Get cannot recover the token. Log the URL only, never the raw
token:

```ts
const sandbox = await client.run(["python", "-m", "http.server", "8000"], {
  services: [
    {
      endpoint: { auth: "share_token", kind: "https" },
      name: "http",
      port: 8000,
      visibility: "public",
    },
  ],
});

const url = sandbox.serviceUrls?.[0]?.url;
const token = sandbox.endpointShareToken;
if (!url || !token) {
  throw new Error(
    "Share-token URL/token missing on create. Delete and recreate; Get/fromId cannot recover the token.",
  );
}
console.log(`URL: ${url}; share token: received`);

const ok = await fetch(url, {
  headers: { "X-Sandbox-Share-Token": token },
});
```

A sandbox may mix open and share-token HTTPS rows. One token covers every
share-token row. Open rows do not need it.

A non-empty `serviceUrls` entry means the hostname was assigned. That is not
the same as the application listening, and not the same as the edge being
ready. Applied timeout is not echoed on `serviceUrls`. When the API applied a
timeout (`requestTimeoutSeconds > 0`), inspect and list echo it on
`serviceEndpoints`, including `url: ""` on a terminal Get that suppressed the
hostname. Those timeout rows stay off `serviceUrls` unless a hostname was
assigned.

Request TLS passthrough with `endpoint: { kind: "tls_passthrough" }` on a
PUBLIC service. Omit `auth` and `requestTimeoutSeconds`. The assigned target
is `host:port` on `serviceAddresses`. Use the host as TLS SNI. The workload
owns certs. TLS addresses stay off `serviceUrls`:

```ts
const sandbox = await client.run(["node"], {
  containerImage: "node:22",
  services: [
    {
      endpoint: { kind: "tls_passthrough" },
      name: "tls",
      port: 8443,
      visibility: "public",
    },
  ],
});

console.log(sandbox.serviceAddresses?.[0]?.address);
```

A non-empty `serviceAddresses` entry means the target was assigned, not that
the application or edge is ready. On a live handle, a later CREATING/RUNNING
Get keeps a cached address per `(port, name)` when that service is still
present and Get omits the endpoint or address. Wire `STATE_PREPARING` maps to
`creating`, so a live handle keeps the address when service rows remain
(visible on Get/poll). `fromId` and list have no Create cache. Any other
status, including `paused` and `unspecified`, clears it.

Set `headlessServices: true` to give services no dedicated virtual address.
A `serviceUrls` entry for a service without an endpoint then holds the
sandbox's own address, which is reachable only from inside the sandbox's
cluster and can change while the sandbox is running. Call `inspect()` for
the current value instead of caching it. Who may connect is unchanged, and
endpoint URLs keep working. The backend rejects it with a `public` service
that has no endpoint, and only runners that support it are eligible.
`runFromTemplate` takes it as an override (`false` clears a template's
`true`); `runFromFile` does not accept it. Handles, `inspect()`, and list
results read it back as `headlessServices`:

```ts
const sandbox = await client.run(["python", "-m", "http.server", "8000"], {
  headlessServices: true,
  services: [{ name: "http", port: 8000, visibility: "custom" }],
});

const info = await sandbox.inspect();
console.log(info.headlessServices, info.serviceUrls?.[0]?.url);
```

Sandbox handles expose cached backend metadata. Use `inspect()` when you need a
fresh one-shot metadata snapshot for traces, tool results, or logs:

```ts
const info = await sandbox.inspect();

const sandboxTrace = {
  sandboxId: info.sandboxId,
  status: info.status,
  exitCode: info.exitCode, // PID-1 / primary-container code, not a command result
  startedAt: info.startedAt?.toISOString(),
  serviceUrls: info.serviceUrls,
  serviceEndpoints: info.serviceEndpoints,
  serviceAddresses: info.serviceAddresses,
  runnerId: info.runnerId,
  statusReason: info.statusReason,
  effectiveRuntimeClass: info.effectiveRuntimeClass,
  attachedVolumeIds: info.attachedVolumeIds,
  containerStatuses: info.containerStatuses, // per container; `status` stays primary-owned
};

console.log(sandboxTrace);
```

Handles also keep client-side state that list and Get results do not carry.
`statusUpdatedAt` is the client time the handle last applied a backend
response. `execStats` counts `exec()` / `commands.run()` calls on that handle;
a `check: true` non-zero exit counts as a failure. `commands.start()` and
`shell()` are not counted:

```ts
console.log(sandbox.statusUpdatedAt?.toISOString());
console.log(sandbox.execStats); // { execCount, execCompletedOk, execCompletedNonzero, execFailures }
```

### Network Updates

Each sandbox is bound to one NetworkConfig that holds its desired rules.
`sandbox.updateNetwork(...)` updates it and applies the change to the running
sandbox before returning. Only the fields you set change, so granting a
hostname leaves the deny flags alone. `egress` and `ingress` each replace the
whole list; `egress: []` clears it back to the policy default:

```ts
const sandbox = await client.create({
  network: { egress: [{ dnsName: "pypi.org" }] },
});

await sandbox.updateNetwork({
  egress: [{ dnsName: "pypi.org" }, { dnsName: "files.pythonhosted.org" }],
});
console.log(sandbox.dnsEgressNames);

await sandbox.updateNetwork({ egress: [] });
```

Pass `updateMask` to choose fields explicitly; a named field you leave unset
is cleared. Pass `etag` from an earlier read to reject the write if someone
else changed the config in between (`CWSandboxEtagMismatchError`; read again
and retry). When an update writes `egress` or `ingress`, the SDK reads the
config first and uses its etag. It also refuses the write if that stored list
holds rules this SDK cannot show, such as rules from a newer API version;
`unsupportedFields` on the result lists those. A sandbox that is still starting is waited on, bounded by
`timeoutMs`. Adding the first hostname to a sandbox created without any may
be rejected if the sandbox's runner can't add hostnames to a running sandbox;
create a new sandbox in that case.

`dnsEgress` controls port-53 DNS to the platform resolver, separately from
hostname grants. `"deny"` blocks DNS lookups while HTTPS to granted hostnames
keeps working. Leave it unset on an update to keep the current mode;
`updateMask: ["dnsEgress"]` with no value resets it to the policy default.
`sandbox.effectiveDnsEgress` shows the mode in effect:

```ts
await sandbox.updateNetwork({ dnsEgress: "deny" });
console.log(sandbox.effectiveDnsEgress); // "deny"
```

Ingress rules apply only to CUSTOM-visibility ports, so updating `ingress`
needs a sandbox that exposes one. `effectiveEgress` and `effectiveIngress`
refresh after the update; the policy may add its own rules to them:

```ts
const server = await client.run(["python", "-m", "http.server", "8080"], {
  services: [{ port: 8080, visibility: "custom" }],
});

await server.updateNetwork({ ingress: [{ tenant: "same_org", ports: [{ port: 8080 }] }] });
console.log(server.effectiveIngress);
```

`create` without `networkConfigId` makes a config for that sandbox and
deletes it when the sandbox ends (`platformManaged: true`). To keep rules
across sandboxes, create one yourself and bind it with `networkConfigId`
(not together with `network`). A config binds to one running sandbox at a
time; `CWSandboxNetworkConfigInUseError` means another sandbox holds it:

```ts
await client.createNetworkConfig("agent-net", {
  network: { egress: [{ dnsName: "pypi.org" }] },
});

const bound = await client.create({ networkConfigId: "agent-net" });
console.log(bound.networkConfigId);
await bound.stop();

const config = await client.getNetworkConfig("agent-net");
console.log(config.network, config.sandboxId, config.etag);
await client.updateNetworkConfig("agent-net", { denyIngress: true });
await client.deleteNetworkConfig("agent-net", { missingOk: true });
```

`runFromTemplate` accepts `networkConfigId` too; `runFromFile` does not.

### Placement

`placementMode` chooses where a sandbox runs: `"serverless"` (the
CoreWeave-managed pool, and the backend default) or `"cks"` (your
organization's own CKS cluster). Pin specific CKS runners with `runnerIds`;
runner IDs need `"cks"` or no `placementMode`. Profile selectors are not
supported in v1; use `runFromTemplate` when you need that style of placement:

```ts
await client.run(["python"], {
  placementMode: "cks",
  runnerIds: ["runner-1"],
});
```

`placementSpillover` lets `create`, `run`, and `withSandbox` try the other mode
once when the first cannot place the sandbox. `"cks_then_serverless"` starts on
CKS and `"serverless_then_cks"` starts on serverless; an explicit
`placementMode` must match the first mode. The SDK spills only on a trusted
placement rejection: runner capacity exhausted, placement rejected or
unsatisfiable, no suitable, overloaded, or unavailable runner, or
`CWSANDBOX_RESOURCE_CEILING_EXCEEDED` (resource ceilings can differ between
modes). Authentication, quota, other invalid requests, and timeouts fail
without spilling. The second attempt uses a new request ID; spilling to
serverless drops `runnerIds`, and `"serverless_then_cks"` rejects them. If
both attempts fail, the error describes the second, and the first attempt's
error is further down its `cause` chain. The default, `"strict"`, never
spills.

Each mode gets its own `createRetryBudgetMs`, so capacity retries in the first
mode run before the spill. `timeoutMs` is one deadline for both attempts.

With a `requestId` (see [Request IDs](#request-ids)), the first mode and its
capacity retries use your key, and the spill uses a key derived from it. A
retry with the same `requestId` after an ambiguous spill error sends the same
derived key, so it gets back the sandbox the spill may have created. If the
first mode has room by then, that retry places a new sandbox there instead, and
the one the spill created may also exist.

```ts
const sandbox = await client.create({
  createRetryBudgetMs: 30_000,
  placementSpillover: "cks_then_serverless",
});
```

`runFromTemplate` and `runFromFile` accept `placementMode` but only
`placementSpillover: "strict"`.

### Runner Discovery

`listRunners` returns every runner visible to your organization, across all pages.
`runnerGroupId`, `gpuType`, `architecture`, `healthyOnly`, and `serviceVisibility` filter on
the server. `includeResources: true` adds live `resources` for runners your organization
owns; shared runners (`isShared`) never report them and report `0` for the `max*`
capacity fields. The `minAvailable*` filters run client-side on `resources`, turn on
`includeResources`, and drop runners without it. Capacity values are reported ceilings
and availability, not a promise that a sandbox will fit.

```ts
const runners = await client.listRunners({
  healthyOnly: true,
  minAvailableCpuMillicores: 2_000,
  serviceVisibility: "public",
});

const owned = runners.find((runner) => !runner.isShared);
if (owned !== undefined) {
  const runner = await client.getRunner(owned.runnerId, {
    organizationId: owned.organizationId,
  });
  console.log(runner.maxCpuMillicores, runner.resources?.availableMemoryBytes);
  await client.run(["python"], { runnerIds: [runner.runnerId] });
}
```

A runner ID is unique only within its organization, so `getRunner` takes the
`organizationId` from `listRunners`. It always asks for live resources and throws
`CWSandboxNotFoundError` (reason `CWSANDBOX_RUNNER_NOT_FOUND`) for an unknown runner.

## Templates

`runFromTemplate(templateId, options?)` starts a sandbox from an organization
template. Omitted options keep template values. Empty `tags: []`, `services: []`,
`annotations: {}`, and `runnerIds: []` mean inherit, not clear — there is no
clear-to-empty operation. Supplying `containerImage` replaces the entire
container list (omitted container settings, including private-image credentials,
are not inherited). Field-level replacement details live on
`SandboxRunFromTemplateOptions`.

If creation returns an accepted sandbox but the readiness wait rejects, the
SDK best-effort stops it. `waitUntilRunning: false` returns immediately after
accept with no automatic cleanup.

`placementMode` replaces the template's placement mode; spillover is not
supported. `secrets: []` requires `containerImage`. `volumes: []` is
rejected. `snapshot()` with multiple inherited scratches is a backend error; one
inherited scratch can infer the volume.

Prefer `withSandboxFromTemplate` for short-lived work. Use `await using` with
`runFromTemplate` for a direct handle with scoped cleanup:

```ts
import { DEFAULT_KEEP_ALIVE_COMMAND } from "@coreweave/cwsandbox/node";

const inherited = await client.withSandboxFromTemplate(
  "template-id",
  async (sandbox) => sandbox.sandboxId,
  { tags: ["example"] },
);

await using replaced = await client.runFromTemplate("template-id", {
  containerImage: "python:3.11",
  command: DEFAULT_KEEP_ALIVE_COMMAND,
  tags: ["example"],
});
await replaced.inspect();
console.log(inherited, replaced.sandboxId);
```

## Compose Files

`runFromFile(contents, options)` starts a sandbox from Compose YAML. `contents`
is a filesystem path or raw file bytes. A string is always opened as a path;
encode Compose text with `new TextEncoder().encode(...)`. Bytes are sent as-is,
so whitespace is part of the request. The file is capped at 256 KiB.

`primaryService` must name a service in the file unless `control` is
`"container_engine"` (see below). Optional `imageOverrides` and CPU/memory
`defaultResources` apply per service. Images must already be pullable; pass
`imagePullCredentials` (one entry per registry) for private registries.
Leftover `build:` is not supported. Volumes, published services, secrets,
mounted files, and container overlays stay on `create` / `run`.

Wait for `running` as usual. If creation is accepted but the readiness wait
rejects, the SDK best-effort stops the sandbox. `waitUntilRunning: false`
returns immediately after accept with no automatic cleanup.

Pass `requestId` to make an ambiguous create error (for example a timeout or
dropped connection) safe to retry: repeating the same request with the same key
returns the original sandbox instead of creating another. Because bytes are not
normalized, the same key with different `contents` (even whitespace) fails with
`CWSANDBOX_REQUEST_ID_CONFLICT`. Without it, each call gets a fresh key. The
key does not help after a readiness failure: the SDK may already have stopped
the sandbox, so a retry with the same key gets that stopped sandbox back. Use a
new key, or pass `waitUntilRunning: false` and call `wait()` yourself.

Prefer `withSandboxFromFile` for short-lived work:

```ts
const contents = new TextEncoder().encode(`services:
  main:
    image: docker.io/library/ubuntu:22.04
    command: ["sleep", "3600"]
`);

await client.withSandboxFromFile(
  contents,
  async (sandbox) => {
    const result = await sandbox.commands.run(["uname", "-s"]);
    console.log(result.stdout);
  },
  {
    primaryService: "main",
    tags: ["example"],
  },
);
```

### Build Logs

When a Compose service build fails, the sandbox ends `failed` with a
`statusReason` starting with `build_`. `sandbox.getBuildLogs(service)` returns
a short-lived link to that build's plain-text log, and `text()` downloads it.
Logs stay available for 24 hours after the build failed, also after the
sandbox is stopped or deleted. Deployments that do not build Compose services
throw `CWSandboxTransportError` with reason `CWSANDBOX_NOT_IMPLEMENTED`.

```ts
import { CWSandboxFailedError } from "@coreweave/cwsandbox";

const built = await client.runFromFile("compose.yaml", {
  primaryService: "app",
  waitUntilRunning: false,
});
try {
  await built.wait();
} catch (error) {
  if (!(error instanceof CWSandboxFailedError)) {
    throw error;
  }
  const logs = await built.getBuildLogs("app");
  console.error(await logs.text());
}
```

`url` is a presigned link that anyone can use until `expireTime` (at most
five minutes), so do not log or share it. It is not an own property of the
result, so `console.log`, `JSON.stringify`, and `toString()` leave it out.
`text()` sends no SDK credentials and treats a redirect as an error; an
expired link answers HTTP 403, so call `getBuildLogs()` again. A missing build,
or one still running, is `CWSandboxNotFoundError`
(`CWSANDBOX_BUILD_LOGS_NOT_FOUND`). Logs still being stored are
`CWSandboxUnavailableError` (`CWSANDBOX_BUILD_LOGS_PENDING`) with
`retryDelayMs`; the SDK does not retry it. Logs that were not captured or
are past 24 hours are `CWSandboxTransportError` with reason
`CWSANDBOX_BUILD_LOGS_UNAVAILABLE` (`metadata` may carry `capture_error` and
`archive_error`) or `CWSANDBOX_BUILD_LOGS_EXPIRED`.

### Container Engine Mode

`control: "container_engine"` runs the file as written under Docker Compose in
a container named `cws-engine`. Omit `primaryService`. The sandbox reaches
`running` once `docker compose up --wait` succeeds. Commands, files, and logs
all reach `cws-engine`, so manage services with `docker compose`. Startup can
take several minutes: pass an explicit `timeoutMs` and keep
`maxLifetimeSeconds` well above it. `sandbox.control` reports
`"container_engine"`; `undefined`, `"unspecified"`, and `"platform"` all mean
platform control.

```ts
const engineContents = new TextEncoder().encode(`services:
  web:
    image: docker.io/library/nginx:1.27
  worker:
    image: docker.io/library/alpine:3.20
    command: ["sleep", "3600"]
`);

await client.withSandboxFromFile(
  engineContents,
  async (sandbox) => {
    await sandbox.commands.run(["docker", "compose", "stop", "worker"]);
    const running = await sandbox.commands.run(["docker", "compose", "ps", "--services"]);
    console.log(sandbox.control, running.stdout);
  },
  {
    control: "container_engine",
    maxLifetimeSeconds: 1800,
    timeoutMs: 600_000,
  },
);
```

## Reconnect, List, And Delete

Get fresh sandbox metadata without creating a sandbox handle:

```ts
const info = await client.get("sandbox-id");
console.log(info.status);
```

Reconnect to an existing sandbox:

```ts
const sandbox = await client.fromId("sandbox-id");
```

`get()` and `fromId()` also accept the `displayName` of an active sandbox. A name does
not match a terminal sandbox; use its UUID. The handle keeps the resolved `sandboxId`
for every later call, so a name reused by a newer sandbox does not redirect it:

```ts
const byName = await client.fromId("build-agent-1");
console.log(byName.sandboxId);
```

Use `fromId()` when you need to run commands, read files, stream logs, or manage lifecycle through a `Sandbox` instance. Use `get()` when you only need current metadata.

List sandboxes — most callers want every **active** match as usable handles.
Listing defaults to active-only (`showTerminated` is false):

```ts
const sandboxes = await client.listAll({
  tags: ["project-demo"],
  pageSize: 25,
});

await Promise.all(sandboxes.map((sandbox) => sandbox.delete()));
```

`listAll()` is an alias of `listSandboxes(...).collect()`. Both return `Sandbox` instances built from list metadata (no extra RPCs until you call methods on a handle). `list()` returns one page of `SandboxInfo` metadata plus an optional `nextPageToken` if you are managing pagination yourself. On the helpers, `timeoutMs` is a wall-clock budget across all pages (default 300 seconds), not a per-page RPC timeout.

Create, get, and list metadata include `tags` and optional `createdAt` (server
creation time, distinct from container `startedAt`). Sandbox handles expose tags
as readonly arrays and return copies of arrays and dates, so caller mutations do
not change cached metadata. `inspect()` refreshes the handle's metadata.

Stream sandboxes as pages arrive:

```ts
for await (const sandbox of client.listSandboxes({ tags: ["project-demo"], pageSize: 25 })) {
  await sandbox.delete();
}
```

Process page batches:

```ts
for await (const page of client.listSandboxes({ tags: ["project-demo"], pageSize: 25 }).byPage()) {
  await Promise.all(page.map((sandbox) => sandbox.delete()));
}
```

One page at a time (manual pagination):

```ts
const { sandboxes, nextPageToken } = await client.list({
  tags: ["project-demo"],
  pageSize: 25,
});
```

Delete through the client or sandbox instance:

```ts
await client.delete("sandbox-id");
await sandbox.delete();
```

By default, deleting a missing sandbox raises `CWSandboxNotFoundError`. Pass
`missingOk: true` for cleanup scripts that should treat “already gone” as
success (same for `stop({ missingOk: true })`):

```ts
await client.delete("sandbox-id", { missingOk: true });
await sandbox.stop({ missingOk: true });
await client.deleteSnapshot("snapshot-id", { missingOk: true });
```

Clean up interrupted **active** work by listing with the same tags you used at
start. Listing defaults to active-only. Do not pass `showTerminated: true`
here — that flag includes terminal rows, it does not mean “stopped only”:

```ts
const sandboxes = await client.listAll({
  tags: ["project-demo"],
});

await Promise.all(sandboxes.map((sandbox) => sandbox.delete({ missingOk: true })));
```

Or stop every active sandbox that carries all of the tags in one call with
`purge`. Pass exactly one selector, non-empty `tags` or `purgeAll: true`;
neither or both throws `CWSandboxValidationError`. Run with `dryRun: true` first
to see how many sandboxes would stop:

```ts
const preview = await client.purge({ tags: ["project-demo"], dryRun: true });
console.log(`would stop ${preview.purgeCount}`);

const result = await client.purge({ tags: ["project-demo"] });
if (result.retryableFailedSandboxIds.length > 0) {
  await client.purge({ tags: ["project-demo"] });
}
```

Scope matches `list`: active sandboxes in your organization, limited to your
own unless you have the `sandbox_admin` permission, which extends it to every
user's sandboxes in the organization. Sandboxes that are already stopping are
skipped and not counted. `purgeCount` is how many this call stopped (on a dry
run, how many it would stop), `failedSandboxIds` lists matches it could not
stop, and `retryableFailedSandboxIds` is the transient subset. The SDK never
retries a purge. If the call rejects, some sandboxes may already be stopping
and there is no partial result; call again with the same selector.

> **Warning:** `purgeAll: true` stops every active sandbox in scope. For a
> `sandbox_admin` caller that includes other people's sandboxes. Prefer tags
> unique to your workload, and run with `dryRun: true` first.

## Error Handling

All SDK errors extend `CWSandboxError` and expose a stable `code` string.
Transport failures may also carry AIP-193 fields when the backend includes
`google.rpc.ErrorInfo` / `RetryInfo` / `BadRequest` in gRPC status details:

- `reason` — branch key (e.g. `CWSANDBOX_SANDBOX_NOT_FOUND`)
- `domain` — namespace; reason→class mapping only applies for `cwsandbox.com`
- `metadata` — ErrorInfo metadata map (always an object; empty when absent)
- `retryDelayMs` — optional RetryInfo hint
- `fieldViolations` — BadRequest `{ field, description }` entries (always an array; empty when absent)

`delete()` and `files.read()` through the Gateway retry a transient failure before
throwing, but only when the server sends gRPC `UNAVAILABLE` with a `RetryInfo` delay of
at most 10s. Each makes up to 3 calls, waiting the server's delay plus up to 20%. With a
`timeoutMs`, the retries stay within it and need at least 5s left for the next call;
without one, no new deadline is added. Aborting the `signal` during a wait stops further
calls. A not-found answer on a retried delete counts as deleted. `stop()` applies the
same retry to its status check and Stop RPC, without the caller's timeout or signal (see
the stop section above), except that `stop({ snapshotOnStop: true })` does not retry its
Stop RPC. Other operations (exec, streams, writes, create, list, and other
gets) do not retry on `UNAVAILABLE`. When the retries run out, the last error is
thrown.

`files.read()` and `files.write()` over a direct data-plane connection also wait and retry
when the runner rejects the call as overloaded (gRPC `RESOURCE_EXHAUSTED` with reason
`CWSANDBOX_RUNNER_OVERLOADED` and a `RetryInfo` delay), with the same limits: up to 3
calls, a delay of at most 10s, and the `timeoutMs` budget. An overloaded rejection without
`RetryInfo`, or with a delay over 10s, is not retried. If the runner is still overloaded,
`dataPlaneMode: "auto"` sends that call through the Gateway within the time left, and
`dataPlaneMode: "direct"` throws `CWSandboxResourceExhaustedError` carrying the server's
`retryDelayMs`. Auto mode also throws that error, without trying the Gateway, when less
than 1s of `timeoutMs` is left.

```ts
import { CWSANDBOX_FILE_TOO_LARGE } from "@coreweave/cwsandbox";
import { CWSandboxEtagMismatchError } from "@coreweave/cwsandbox";
import { CWSandboxNetworkConfigInUseError } from "@coreweave/cwsandbox";
import { CWSandboxNotFoundError } from "@coreweave/cwsandbox";
import { CWSandboxStreamBackpressureError } from "@coreweave/cwsandbox";
import { CWSandboxTimeoutError } from "@coreweave/cwsandbox";
import { CWSandboxTransportError } from "@coreweave/cwsandbox";
import { CWSandboxUnavailableError } from "@coreweave/cwsandbox";
import { CWSandboxValidationError } from "@coreweave/cwsandbox";
import { CWSandboxVolumeInUseError } from "@coreweave/cwsandbox";
import { isCWSandboxError } from "@coreweave/cwsandbox";

try {
  await sandbox.wait({ timeoutMs: 10_000 });
} catch (error) {
  if (error instanceof CWSandboxTimeoutError) {
    console.error("Sandbox did not become ready in time.");
  } else if (error instanceof CWSandboxUnavailableError) {
    console.error("Sandbox service is temporarily unavailable.");
  } else if (error instanceof CWSandboxNotFoundError) {
    console.error("Sandbox no longer exists.");
  } else if (error instanceof CWSandboxEtagMismatchError) {
    console.error("NetworkConfig changed since it was read; read it again and retry.");
  } else if (error instanceof CWSandboxNetworkConfigInUseError) {
    console.error("Another running sandbox is bound to that NetworkConfig.");
  } else if (error instanceof CWSandboxVolumeInUseError) {
    console.error("A sandbox is still attached to that Volume.");
  } else if (error instanceof CWSandboxStreamBackpressureError) {
    console.error("Drain streams faster or use files.readStream / writeStream.");
  } else if (
    error instanceof CWSandboxTransportError &&
    error.reason === CWSANDBOX_FILE_TOO_LARGE
  ) {
    console.error("File too large for unary path; use streaming.");
  } else if (error instanceof CWSandboxValidationError) {
    console.error(error.message);
  } else if (isCWSandboxError(error)) {
    console.error(error.code, error.message);
  } else {
    throw error;
  }
}
```

Transport errors may also include `operation`, `sandboxId`, `transport`, and
`transportCode` for logging. Raw gRPC trailing metadata stays on `error.cause`
when the failure came from the Node gRPC transport.

## Testing Without Credentials

Factories are the only supported creation path. Transport replacement and constructing
`SandboxClient` / `Sandbox` implementations directly are not supported public APIs.

To unit test application code, prefer supplying a `SandboxClient` interface fake to the
code under test (not a transport). Alternatively, use the Node factory with a mock API
key and intercept network calls.

For an example of how the package itself tests with fake implementations, see
`src/transport.contract.test.ts` in the source tree.

## Environment

Copy `.env.example` for local experiments:

```bash
CWSANDBOX_API_KEY=
CWSANDBOX_BASE_URL=https://api.cwsandbox.com
# CWSANDBOX_TEMPLATE_ID=   # optional reduced runFromTemplate smoke
# CWSANDBOX_SMOKE_RUNTIME_CLASS=   # optional runtimeClass smoke
# CWSANDBOX_SMOKE_VOLUME_ID=       # optional registered-volume smoke (mounted read-only)
WANDB_API_KEY=
WANDB_ENTITY=
WANDB_PROJECT=
WANDB_SANDBOX_BASE_URL=
```

Do not put secret values in `environmentVariables`, `annotations`, or tags.
Use `secrets` for store-backed injection (see [Secrets](#secrets)).

## Development

This package lives in a pnpm monorepo. From the repository root:

```bash
pnpm install
pnpm check
```

Useful root commands:

- `pnpm test` runs core unit tests.
- `pnpm test:types` runs public API type tests.
- `pnpm test:readme` typechecks TypeScript examples in this README.
- `pnpm test:package` builds the package and checks real package exports from fixture consumers.
- `pnpm format:fix` applies Oxfmt formatting.
- `pnpm lint:fix` applies Oxlint fixes.
- `pnpm fix` runs lint fixes and formatting.
- `pnpm smoke` runs the credential-gated live e2e smoke suite, including W&B auth when `WANDB_API_KEY` or a W&B `.netrc` entry is available.
- `pnpm smoke:stress` runs the credential-gated standard stress smoke suite.
- `pnpm smoke:stress -- --heavy` runs the larger manual stress smoke suite.
- `pnpm smoke:stress -- --cleanup --tag <stress-tag>` deletes sandboxes from an interrupted stress run.

`pnpm check` is offline and credential-free, including README example typechecks. `pnpm smoke` and stress smoke commands skip CoreWeave-auth tests when `CWSANDBOX_API_KEY` is not set, and skip W&B-auth tests when no `WANDB_API_KEY` or W&B `.netrc` credential resolves. The `runFromTemplate` smoke is reduced: it needs `CWSANDBOX_TEMPLATE_ID` and does not mint or delete that template. The default smoke suite uses default internet egress and `network.denyEgress` for the no-internet check. DNS-mode smoke checks that `denyEgress` alone still resolves names and that `dnsEgress: "deny"` blocks lookups; it skips when no runner can enforce a DNS deny. Hostname-grant smoke probes `pypi.org` and `*.pypi.org` over HTTPS and skips when the fleet cannot admit names. Stress smoke is intentionally not part of `pnpm check`; it creates live sandboxes and uses bounded workloads to exercise larger logs, streams, stdin, files, pagination, and cleanup paths.

## License

This package is licensed under the Apache-2.0 license. See
[`LICENSE-Apache-2.0.txt`](./LICENSE-Apache-2.0.txt) and [`NOTICE`](./NOTICE).

Repository examples under `examples/` are licensed under the BSD-3-Clause license.
