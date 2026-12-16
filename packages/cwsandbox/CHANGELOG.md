<!--
SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
SPDX-License-Identifier: BSD-3-Clause
SPDX-PackageName: cwsandbox
-->

# Changelog

## Unreleased

### Bug Fixes

- Stop sending `stdin: false` for `commands.start()` without `stdin` to avoid
  a server bug that loses later output and can stall large file reads. This
  changes the behavior shipped in 1.2.0: stdin currently stays open instead
  of starting at EOF, so commands that read stdin can wait until their timeout.
  To give a command EOF, run it through a shell and append `</dev/null`, for
  example `["/bin/sh", "-c", "my-tool </dev/null"]`.

## [1.4.0](https://github.com/coreweave/cwsandbox-js/compare/v1.3.0...v1.4.0) (2026-12-16)


### Features

* **cwsandbox:** support private file-system snapshots ([#131](https://github.com/coreweave/cwsandbox-js/issues/131)) ([e1b4719](https://github.com/coreweave/cwsandbox-js/commit/e1b4719425b0a59cd1e698aa73b308bbba955455))

## [1.3.0](https://github.com/coreweave/cwsandbox-js/compare/v1.2.0...v1.3.0) (2026-12-11)


### Features

* **cwsandbox:** accept a caller-owned requestId on create and run ([#111](https://github.com/coreweave/cwsandbox-js/issues/111)) ([388ce62](https://github.com/coreweave/cwsandbox-js/commit/388ce620f5a71ba24f392cc3cddff151f47465a0))
* **cwsandbox:** add files.uploadDirectory with resumable parts ([#110](https://github.com/coreweave/cwsandbox-js/issues/110)) ([d4b1fca](https://github.com/coreweave/cwsandbox-js/commit/d4b1fcab3dc5a974bf7755f5de46596ae96f56eb))
* **cwsandbox:** add headlessServices create option ([#118](https://github.com/coreweave/cwsandbox-js/issues/118)) ([19fc7ec](https://github.com/coreweave/cwsandbox-js/commit/19fc7ec22e9ec2ed325df6efcaf376f6b3d510ef))
* **cwsandbox:** add per-client custom auth to the Node client ([#115](https://github.com/coreweave/cwsandbox-js/issues/115)) ([f39e132](https://github.com/coreweave/cwsandbox-js/commit/f39e13204cdfc16db11aaa6aad97d9b87a1f72d2))
* **cwsandbox:** add placement mode and spillover on create ([#122](https://github.com/coreweave/cwsandbox-js/issues/122)) ([d803ecf](https://github.com/coreweave/cwsandbox-js/commit/d803ecf5c2e006bd54a27733cfa9de50162aa9ca))
* **cwsandbox:** add runner discovery and snapshot bucket config ([#119](https://github.com/coreweave/cwsandbox-js/issues/119)) ([ea3e3b5](https://github.com/coreweave/cwsandbox-js/commit/ea3e3b59a2a0b1b15cf9683acd5aa00eab1aca34))
* **cwsandbox:** support stop({ snapshotOnStop }) ([#120](https://github.com/coreweave/cwsandbox-js/issues/120)) ([7aecffe](https://github.com/coreweave/cwsandbox-js/commit/7aecffe83e19c3dbfd81efd1b703b5a0e9f014b6))
* **errors:** give snapshot errors a shared base class and snapshot ID ([#106](https://github.com/coreweave/cwsandbox-js/issues/106)) ([c1b1185](https://github.com/coreweave/cwsandbox-js/commit/c1b118582b72cbb432b2b4e4db74aa3a70f83c5a))


### Bug Fixes

* **cwsandbox:** keep multi-byte characters split across exec and log frames ([#129](https://github.com/coreweave/cwsandbox-js/issues/129)) ([e5c6232](https://github.com/coreweave/cwsandbox-js/commit/e5c6232bd853133d17f4d397d8b80c49126d0809))
* **cwsandbox:** stop asking the server for no exec stdin ([#130](https://github.com/coreweave/cwsandbox-js/issues/130)) ([32bf891](https://github.com/coreweave/cwsandbox-js/commit/32bf89128d811bceb3cbb67c137691a9e4d907ab))
* **cwsandbox:** stop files.writeStream hanging when the stream ends mid-write ([#123](https://github.com/coreweave/cwsandbox-js/issues/123)) ([70e459c](https://github.com/coreweave/cwsandbox-js/commit/70e459c8f9dfc0dea02e39cb93b7a01bcc1c6b1b))

## [1.2.0](https://github.com/coreweave/cwsandbox-js/compare/v1.1.0...v1.2.0) (2026-12-04)


### Features

* **cwsandbox:** add client.purge for bulk stop by tags ([#116](https://github.com/coreweave/cwsandbox-js/issues/116)) ([e343834](https://github.com/coreweave/cwsandbox-js/commit/e343834d74c241fed4f565a6722393ed8316bf42))
* **cwsandbox:** add getBuildLogs for failed Compose builds ([#121](https://github.com/coreweave/cwsandbox-js/issues/121)) ([850b524](https://github.com/coreweave/cwsandbox-js/commit/850b524e007cfc38aff5ee28221643f2db5a5a55))
* **cwsandbox:** add Volume API with platform-managed storage ([#114](https://github.com/coreweave/cwsandbox-js/issues/114)) ([0976b59](https://github.com/coreweave/cwsandbox-js/commit/0976b590a9647c659ff7ef96ee8447c8373120a7))
* **cwsandbox:** filter listSnapshots by source sandbox on the server ([#109](https://github.com/coreweave/cwsandbox-js/issues/109)) ([437cddd](https://github.com/coreweave/cwsandbox-js/commit/437cdddaef16327c5be0d90cf246e2cbb0df04fd))
* **cwsandbox:** support sandbox display names ([#107](https://github.com/coreweave/cwsandbox-js/issues/107)) ([a884204](https://github.com/coreweave/cwsandbox-js/commit/a8842041df9851a36be8c9c9542435e9af2f3687))


### Bug Fixes

* **cwsandbox:** ask the server for no exec stdin unless stdin is requested ([#113](https://github.com/coreweave/cwsandbox-js/issues/113)) ([8f6b042](https://github.com/coreweave/cwsandbox-js/commit/8f6b04249e2a934e3b261dcfed4228b5de07639d))
* **cwsandbox:** back off direct connection retries after UNIMPLEMENTED ([#117](https://github.com/coreweave/cwsandbox-js/issues/117)) ([d96bb8c](https://github.com/coreweave/cwsandbox-js/commit/d96bb8cb26fd96e717be981427a5206da9b1526d))

## 1.1.0

- Add GPU resources on create and on template container overrides:
  `resources.gpu` (`{ count, type?, memoryGb? }`), matching the Python SDK's
  `gpu` resource option. In requests/limits form, `gpu` sits next to
  `requests` and `limits`. `resourceRequests` / `resourceLimits` include
  `gpu` when the server echoes it. `runFromFile` `defaultResources` still
  rejects GPU.
- `exec` with `timeoutMs` now stays within the timeout when a direct-mode call
  is retried on a new runner because its shard is retiring. The retry's lease
  wait and RPC get only the time left; before, the retry got a full
  `timeoutMs` again. If no time is left, `exec` throws `CWSandboxTimeoutError`
  with the retiring error as its `cause` instead of retrying. In `direct` mode,
  a retry lease wait that runs out of time also throws `CWSandboxTimeoutError`
  rather than `CWSandboxUnavailableError`. Calls without `timeoutMs` are
  unchanged.
- Detect startup readiness sooner. For sandboxes this client created, status
  polls during `pending` / `creating` are at most 500ms apart for the first 15s
  after the create request, instead of backing off toward 2s. Slower starts
  return to the normal backoff, and adopted sandboxes (`fromId`, `list`) keep
  it throughout. Matches the Python SDK.
- Add multi-container sandboxes. `create({ containers })` takes a primary plus
  named sidecars (image, command, args, env, resources, mounted files, secrets,
  volume mounts per container). `containers` cannot be combined with the
  single-container options (including `imagePullCredentials`,
  `securityContext`, and `workingDir`) or a `run()` command. Only the primary may request
  GPU. Exec, `commands.start`, `shell`, `logs.*`, and `files.*` accept a
  `container` option; omit it to target the primary. `sandbox.containers` reads the spec back with `primary`
  set so it can be passed to create again, except on engine sandboxes, which
  echo an image-less `cws-engine` row. Fields the SDK does not model are not
  read back.
- Decode `google.rpc.BadRequest` from gRPC status details. Transport errors
  expose `fieldViolations` (`{ field, description }[]`, empty when absent),
  matching the Python SDK's `field_violations`.
- Large file reads (`files.readStream`, and `files.read` above the unary
  limit) no longer crawl at about 0.5 MiB/s or fail with
  `CWSandboxStreamTruncatedError`. The gRPC channels now use a 16 MiB HTTP/2
  receive window instead of the 64 KiB default.
- `create`, `run`, and `withSandbox` now best-effort `stop` an accepted
  sandbox when the readiness wait rejects (failed status, `timeoutMs`, or
  abort) and rethrow the original error, matching `runFromTemplate` and
  `runFromFile`. Cleanup does not use the caller's `signal`, so the rejection
  can arrive up to about 30s later. To keep the sandbox after a failed
  readiness wait, pass `waitUntilRunning: false` and call `sandbox.wait()`
  yourself.
- `files.read` and `files.readText` (single and batch) now stop the
  unknown-size StreamExec fallback at 256 MiB, cancel the stream, and throw
  `CWSandboxFileError` with reason `CWSANDBOX_FILE_TOO_LARGE`. Before, the
  fallback buffered the whole file. Use `files.readStream` for larger files.
- Direct `files.read()` / `files.write()` now honor `RetryInfo` when the runner
  rejects the call as overloaded (`RESOURCE_EXHAUSTED`,
  `CWSANDBOX_RUNNER_OVERLOADED`): up to 3 calls, delay at most 10s, within
  `timeoutMs`. If it stays overloaded, `dataPlaneMode: "auto"` sends that call
  through the Gateway; `"direct"` throws `CWSandboxResourceExhaustedError` with
  `retryDelayMs`. Overloaded reads no longer fall back to a StreamExec re-read.
  Concurrent file calls on one sandbox that used to fail now succeed in auto
  mode. An overloaded call can take a few seconds longer to return or fail; a
  `timeoutMs` shorter than 5s plus the server's delay skips the retries.
- Add `requestId` to `runFromFile` / `withSandboxFromFile` options. The key
  makes an ambiguous create error safe to retry; the same key with different
  `contents` bytes fails with `CWSANDBOX_REQUEST_ID_CONFLICT`. After a
  readiness failure the SDK may have stopped the sandbox, so use a new key, or
  pass `waitUntilRunning: false` and call `wait()` yourself.
- Expose status read-back fields on sandbox handles and on create, Get, and
  list results: `containerStatuses`, `effectiveRuntimeClass`,
  `attachedVolumeIds`, `effectiveEgress`, and `effectiveIngress`. Each status
  response replaces them, so a field the latest response omits reads
  `undefined`. Handles also add client-side `statusUpdatedAt` and `execStats`.
  `execStats` counts only `exec()` and `commands.run()`; unlike the Python SDK,
  it does not count streaming `commands.start()` or `shell()`. The new
  `Sandbox` interface members are optional, so existing `Sandbox`
  implementations keep compiling.
- Add create-spec fields from the Python SDK to `create` / `run` /
  `withSandbox`: `runtimeClass`, `workingDir`, and `securityContext` (`""`
  means unset for the two strings; `seccompProfile` takes any non-empty string),
  single-entry `imagePullCredentials`, `network.ingress` rules (`IngressRule`
  with exactly one of `cidr`, `tenant`, or `any: true`), and registered Volume
  mounts in `volumes` (entries with `volumeId`, optional `subPath` /
  `readOnly`). `runFromTemplate` also accepts registered Volume entries. A
  field from the other volume kind (`subPath` / `readOnly` on a scratch,
  `size` / `restoreFromSnapshotId` on a registered Volume) is rejected. Add a
  `volumeIds` filter to `list` / `listAll` / `listPages`.
- `runFromTemplate` now rejects `runtimeClass`, `securityContext`, and
  `workingDir` instead of silently dropping them. Use `create` / `run` for
  these fields until template support lands.
- `SandboxRunOptions["volumes"]` widens to
  `(ScratchVolumeOptions | RegisteredVolumeOptions)[]`. Code that only builds
  options is unaffected, and reading `size` or `restoreFromSnapshotId` from an
  entry still compiles. Code that passes an entry where a `ScratchVolumeOptions`
  is expected must narrow first, for example with `volume.volumeId === undefined`.
- Add NetworkConfig support. `sandbox.updateNetwork(network, options)` changes
  a running sandbox's `denyEgress`, `denyIngress`, `dnsEgress`, and HTTPS
  hostname egress without recreating it, then refreshes `dnsEgressNames` and
  `effectiveDnsEgress`. `sandbox.networkConfigId`
  names the bound config. `client.createNetworkConfig` / `getNetworkConfig` /
  `listNetworkConfigs` / `updateNetworkConfig` / `deleteNetworkConfig` manage
  configs directly; pass `networkConfigId` to `create` / `run` /
  `runFromTemplate` to bind a caller-created config (mutually exclusive with
  `network`). Updates take an optional `updateMask` (defaults to the fields set
  on `network`) and `etag`. An update that writes `egress` or `ingress` reads
  the config first and refuses with `CWSandboxValidationError` when that list
  holds rules this SDK cannot represent, so they are never silently removed. New errors: `CWSandboxNetworkConfigInUseError`,
  `CWSandboxEtagMismatchError`; `CWSANDBOX_NETWORK_CONFIG_NOT_FOUND` maps to
  not-found and `CWSANDBOX_DNS_EGRESS_UNAVAILABLE` is retryable. Requires a
  backend with live network updates; older backends return no
  `networkConfigId`. `unsupportedFields` reports stored rule lists the SDK
  cannot show.
- Add `network.dnsEgress` (`"allow"` / `"deny"`) for port-53 DNS to the
  platform resolver, on create and on network updates, and
  `sandbox.effectiveDnsEgress` for the mode in effect. On update, leave
  `dnsEgress` unset to keep the current mode, or name it in `updateMask`
  without a value to reset it to the policy default.
- `network.egress` takes every egress rule type, in the same shape as
  `IngressRule`: set exactly one of `dnsName`, `cidr` (`CidrBlock`), `tenant`,
  `any: true`, or `selector` (`SelectorBlock`), plus optional `ports`. A
  `dnsName` rule's `ports` must be omitted or list only TCP 443. Rules work on
  create, template overrides, and network updates. Network updates can also
  write `ingress` (`updateMask: ["ingress"]`). NetworkConfig results read
  stored egress and ingress rules back in full. A hostname rule reads back
  without its TCP 443 `ports`.
- `EgressRule.dnsName` is now optional, so reading it from an `EgressRule`
  gives `string | undefined`. Code that only builds hostname rules is
  unaffected.

## 1.0.0

- Add HTTPS `auth: "share_token"`. Create returns `endpointShareToken` once
  (and the live handle keeps it across `wait` / `inspect`). Get, list, and
  `fromId` omit it. Callers send `X-Sandbox-Share-Token` themselves; the SDK
  does not attach it. If create succeeds without a URL or token, delete and
  recreate — Get cannot recover the token. Live smoke skips when the fleet
  returns `CWSANDBOX_HTTPS_SHARE_TOKEN_NOT_SUPPORTED`.
- Add `client.runFromFile(contents, options)` and
  `client.withSandboxFromFile(contents, callback, options)` to start a sandbox
  from pull-only Compose YAML. `contents` is a filesystem path or raw
  `Uint8Array` bytes (sent as-is; 256 KiB cap). A string is always opened as a
  path. `primaryService` is required. Optional `imageOverrides` and CPU/memory
  `defaultResources` apply per service. Leftover Compose `build:` is not
  implemented. Volumes, published services, secrets, mounted files, and
  container overlays are rejected; those callers use `create` / `run`. A
  rejected readiness wait after accept best-effort `stop`s the sandbox and
  rethrows the original error.
- Retry `client.delete()`, `sandbox.delete()`, Gateway `files.read()`, and
  `sandbox.stop()`'s status check and Stop RPC when the call fails with gRPC
  `UNAVAILABLE` and a `RetryInfo` delay of 0–10s. At most 3 calls per RPC.
  Bare `UNAVAILABLE` and other RPCs are unchanged. A not-found on a retry of
  delete or stop counts as done.

## 0.5.0-beta.0

- Add create-time TLS passthrough product endpoints (`endpoint.kind:
  "tls_passthrough"` on a PUBLIC service). `auth` and `requestTimeoutSeconds`
  must be omitted. Create, Get, list, and `fromId` fill `serviceAddresses`
  as `{ port, name, kind, address }` where `address` is `host:port`. Use the
  host as TLS SNI; the workload owns certs. TLS stays off `serviceUrls`. On a
  live handle, a later CREATING/RUNNING Get keeps a cached address per
  `(port, name)` when that row is still present and Get omits the endpoint or
  address. Any other status, including `paused` and `unspecified`, clears it.
  Vendored v1 stubs are refreshed from BSR `183ca230…`
  (`EndpointStatus.address`). Wire `STATE_PREPARING` maps to `creating`.
- Wait and poll remap wire `unspecified` to `completed` before `onStatus`,
  target matching, and completed-only exit-code grace. `inspect()`, `fromId()`,
  and list stay `unspecified`.
- Add `serviceEndpoints` (`HttpsEndpointStatus`) for HTTPS rows whose proto
  `requestTimeoutSeconds` is greater than 0, including an empty `url`. Replace
  the list on each Get like `serviceUrls`. Timeout rows stay off `serviceUrls`
  unless a hostname was assigned.
- Clear `dnsEgressNames` when Get omits them or echoes an empty list. Retain
  `exposedPorts` when Get omits services or maps an empty list; a nonempty
  mapped list replaces.
- Add `dataPlaneMode` (`auto`, `direct`, or `gateway`) for sandbox exec, shell,
  logs, and file operations. `auto` prefers operation-scoped direct mTLS with a
  bounded gateway fallback; lifecycle and management calls remain on the API.
- Add optional `requestTimeoutSeconds` on HTTPS `Endpoint`. Omit/`0` keeps
  the platform default (15s on serverless). The SDK only checks that the
  value is a non-negative integer; Aviato currently accepts `0` or
  `[15, 900]`. This is the server-side product HTTPS clock, not `timeoutMs`.
  Vendored v1 stubs are refreshed from BSR `ab2502c2…`
  (`SandboxSpec.primary_container` is reserved; the SDK sets
  `Container.primary` on the lone `main` container and on template
  container overlays).
- Normalize inspect/`exposedPorts` protocols to lowercase `tcp` / `udp` /
  `sctp` (`ServiceProtocol`) instead of uppercase proto names. Beta API
  normalization: create and inspect now share the same protocol strings.

## 0.4.0-beta.0

- Add `client.runFromTemplate(templateId, options?)` and
  `client.withSandboxFromTemplate(templateId, callback, options?)` to start
  sandboxes from an organization template. Omitted overlays inherit. Empty
  `tags` / `services` / `annotations` / `runnerIds` inherit. Any defined
  `network`, including `{}`, replaces the template network. `containerImage`
  replaces the whole container list (omitted container fields, including
  `imagePullCredentials`, are not inherited). Template overlays do not accept
  `objectStorageAccess`. A rejected readiness wait after accept best-effort
  `stop`s the sandbox and rethrows the original error. Live smoke is reduced:
  set `CWSANDBOX_TEMPLATE_ID` to a pre-created org template; the suite does
  not mint or delete that template.
- Add `network.egress` create-time DNS-name HTTPS grants (`{ dnsName }`) and
  echo granted names as `dnsEgressNames` from status. Exact names or a single
  leftmost wildcard; `"*"` is not a sandbox grant and cannot combine with
  `denyEgress`.

## 0.3.0-beta.0

- Add `fileSystemSnapshot` create option, `sandbox.snapshot()`,
  `client.getSnapshot`, `client.listSnapshots`, and
  `client.deleteSnapshot(snapshotId, { missingOk })` for scratch-volume archives
  (not container overlay). Default snapshot wait is 600s plus 5s observation
  slack. `snapshot()` returns the READY Get record (Python `snapshot()` returns
  only the ID; use `get_snapshot` there). `listSnapshots` collects all pages
  and filters `sourceSandboxId` / `state` client-side.
- Add `volumes` / `ScratchVolumeOptions` on create for named scratch mounts
  (mutually exclusive with `fileSystemSnapshot`). Convenience create still
  names the volume `workspace`. `snapshot()` omits `scratchVolumeName` for a
  single scratch and rejects client-side when this process created more than
  one.
- Add `objectStorageAccess` on create for temporary object-storage credentials.
- Map trusted `CWSANDBOX_FSS_SIZE_EXCEEDED`, `CWSANDBOX_FSS_QUOTA_EXCEEDED`,
  and `CWSANDBOX_FSS_BUCKET_MISMATCH` to dedicated
  `CWSandboxTransportError` subclasses (`CWSandboxSnapshotSizeExceededError`,
  `CWSandboxSnapshotQuotaExceededError`,
  `CWSandboxSnapshotBucketMismatchError`). `CWSANDBOX_FSS_NOT_READY` stays a
  generic transport error; throttle / inflight / bucket-provisioning stay
  unavailable.

Sandbox v1 public beta. Breaking vs `0.1.0-beta.0` (v1beta2 create options
and inspect fields).

- Cut the public SDK from Sandbox v1beta2 to v1 (`CreateSandbox`, one
  `SandboxService`, pinned BSR commit `95e41f6a01534851b3e000549a1b2144`)
- Replace create-time `ports` / `egressMode` / `ingressMode` with `services`
  and `network.denyEgress` / `network.denyIngress`. Removed names are omitted
  from v1 types and are not mapped. Inspect still reports `exposedPorts` as
  output; that is not the removed create-time `ports` field. `denyIngress`
  only affects CUSTOM-visibility ports.
- List terminal-state sandboxes with `showTerminated`; inspect now exposes
  `serviceUrls` instead of `profileId` / `serviceAddress` / applied network
  modes. A `serviceUrls` hostname is assigned, not listening, and not
  edge-ready.
- Remove incomplete public `snapshotOnStop` from `stop()` until file-system
  snapshots (FSS) are supported end-to-end
- Parse AIP-193 `ErrorInfo` / `RetryInfo` from gRPC status details and expose
  `reason`, `domain`, `metadata`, and `retryDelayMs` on transport errors
- Domain-gated remaps for `CWSANDBOX_SANDBOX_NOT_FOUND` and unavailable reasons
- Add `missingOk` (default `false`) to `stop` and `delete`; deleting a missing
  sandbox no longer always succeeds — pass `{ missingOk: true }` for cleanup

## 0.1.0-beta.0

Initial public beta packaging for `@coreweave/cwsandbox`.

- Multi-package monorepo layout under `packages/cwsandbox`
- Publish metadata (`repository`, `homepage`, `bugs`, `publishConfig`)
- ESM-only Node.js `>=22` SDK with `/node` and `/wandb` entrypoints
