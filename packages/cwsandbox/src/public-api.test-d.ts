// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { expectTypeOf, test } from "vitest";

import {
  type BuildLogs,
  CWSandboxExecutionError,
  type CWSandboxNameInUseError,
  type CWSandboxTransportError,
  DEFAULT_GRACEFUL_SHUTDOWN_SECONDS,
  DEFAULT_KEEP_ALIVE_COMMAND,
  DEFAULT_SNAPSHOT_TIMEOUT_MS,
  type Command,
  type CommandInputWriter,
  type CommandProcess,
  type CommandOutputStream,
  type CommandInput,
  type CommandProcessWithStdin,
  type CommandProcessStatus,
  type Container,
  type DataPlaneMode,
  type FileOptions,
  type FileReadResult,
  type FileTextReadResult,
  type FileWrite,
  type FileWrites,
  type FileSystemSnapshotOptions,
  type FileSystemSnapshotBucketConfig,
  type FileSystemSnapshotBucketMode,
  type FileSystemSnapshotResult,
  type RegisteredVolumeOptions,
  type ScratchVolumeOptions,
  type SeccompProfile,
  type SecurityContext,
  type GetSandboxResult,
  type ListRunnersOptions,
  type LogEntry,
  type LogEntryStream,
  type LogRawChunk,
  type LogRawStream,
  type LogReadOptions,
  type LogResumeCursor,
  type LogStream,
  type LogStreamOptions,
  type ListSandboxesResult,
  type MountedFile,
  type MountedFileContent,
  type MountedFiles,
  type Endpoint,
  type EndpointAuth,
  type GpuSpec,
  type HttpsEndpoint,
  type HttpsEndpointStatus,
  type ImagePullCredentials,
  type TlsPassthroughEndpoint,
  type TlsPassthroughEndpointStatus,
  type NetworkConfigResult,
  type ManagedVolumeSource,
  type PvcVolumeSource,
  type VolumeResult,
  type VolumeSource,
  type VolumeState,
  type NetworkConfigUnsupportedField,
  type NetworkConfigUpdateField,
  type NetworkOptions,
  type DnsEgressMode,
  type EffectiveEgressRule,
  type EffectiveIngressRule,
  type EgressRule,
  type IngressRule,
  type ObjectStoragePermission,
  type PlacementMode,
  type PlacementSpillover,
  type ProcessResult,
  type PurgeOptions,
  type PurgeResult,
  type RequestOptions,
  type ResourceScope,
  type ResourceRequestsAndLimits,
  type RunnerInfo,
  type RunnerResources,
  type Sandbox,
  type SandboxAnnotations,
  type SandboxAuth,
  type SandboxAuthHeaders,
  type SandboxAuthStrategy,
  type SandboxClient,
  type SandboxContainerStatus,
  type SandboxControl,
  type SandboxExecStats,
  type SandboxExposedPort,
  type SandboxInfo,
  type SandboxList,
  type SandboxListOptions,
  type SandboxMetadata,
  type SandboxObjectStorageAccess,
  type SandboxResourceSpec,
  type SandboxFileContents,
  type SandboxFileType,
  type SandboxRunFromFileOptions,
  type SandboxRunFromTemplateOptions,
  type SandboxRunOptions,
  type SandboxStatus,
  type SandboxTag,
  type SecretInput,
  type Secrets,
  type Service,
  type ServiceUrl,
  type StartSandboxResult,
  type StartCommandOptionsWithStdin,
  type TerminalResult,
  type TerminalSession,
  type WaitOptions,
  type VolumeMount,
  type WaitTargetStatus,
} from "./index.js";
import {
  apiKeyAuth,
  createSandboxClient,
  createSandboxClientFromEnv,
  type NodeSandboxClientOptions,
  type CWSandboxEnvironment,
} from "./node/index.js";
import {
  createSandboxClient as createWandbSubpathClient,
  createSandboxClientFromEnv as createWandbSubpathClientFromEnv,
  type WandbSandboxClientOptions,
  type WandbSandboxEnvironment,
} from "./wandb/index.js";

// SandboxClient / Sandbox are type-only interfaces; factories are the supported creation path.
declare const client: SandboxClient;

test("public API types", async () => {
  const dataPlaneMode: DataPlaneMode = "direct";
  const nodeOptions: NodeSandboxClientOptions = { apiKey: "test-key", dataPlaneMode };
  const nodeEnv: CWSandboxEnvironment = { CWSANDBOX_API_KEY: "test-key" };
  const wandbOptions: WandbSandboxClientOptions = {
    apiKey: "wandb-key",
    entity: "team",
    project: "project",
  };
  const wandbEnvironment: WandbSandboxEnvironment = {
    WANDB_API_KEY: "wandb-key",
    WANDB_ENTITY: "team",
    WANDB_PROJECT: "project",
  };
  expectTypeOf(createSandboxClient(nodeOptions)).toEqualTypeOf<SandboxClient>();
  expectTypeOf(createSandboxClientFromEnv(nodeEnv)).toEqualTypeOf<SandboxClient>();
  expectTypeOf(createWandbSubpathClient(wandbOptions)).toEqualTypeOf<SandboxClient>();
  expectTypeOf(createWandbSubpathClientFromEnv(wandbEnvironment)).toEqualTypeOf<SandboxClient>();

  const authStrategy: SandboxAuthStrategy = {
    headers: async () => apiKeyAuth("test-key"),
  };
  expectTypeOf(apiKeyAuth).returns.toEqualTypeOf<SandboxAuthHeaders>();
  expectTypeOf<NodeSandboxClientOptions["auth"]>().toEqualTypeOf<SandboxAuth | undefined>();
  expectTypeOf(createSandboxClient({ auth: authStrategy })).toEqualTypeOf<SandboxClient>();
  expectTypeOf(
    createSandboxClient({ auth: { "x-api-key": "test-key" } }),
  ).toEqualTypeOf<SandboxClient>();

  expectTypeOf(DEFAULT_KEEP_ALIVE_COMMAND).toExtend<CommandInput>();
  expectTypeOf(DEFAULT_GRACEFUL_SHUTDOWN_SECONDS).toEqualTypeOf<10>();
  expectTypeOf(DEFAULT_SNAPSHOT_TIMEOUT_MS).toEqualTypeOf<600_000>();
  const sandboxRunOptions: SandboxRunOptions = { dataPlaneMode: "auto", waitUntilRunning: false };
  expectTypeOf(sandboxRunOptions.dataPlaneMode).toEqualTypeOf<DataPlaneMode | undefined>();
  expectTypeOf(sandboxRunOptions.waitUntilRunning).toEqualTypeOf<boolean | undefined>();
  expectTypeOf(client.create()).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  expectTypeOf(client.create({ waitUntilRunning: false })).toEqualTypeOf<
    ReturnType<SandboxClient["create"]>
  >();
  expectTypeOf(client.withSandbox(async (sandbox) => sandbox.sandboxId)).toEqualTypeOf<
    Promise<string>
  >();
  expectTypeOf(
    client.withSandbox(["python"], async (sandbox) => sandbox.sandboxId, {
      waitUntilRunning: true,
    }),
  ).toEqualTypeOf<Promise<string>>();
  expectTypeOf(client.runFromTemplate("template-id")).toEqualTypeOf<
    ReturnType<SandboxClient["runFromTemplate"]>
  >();
  expectTypeOf(client.runFromTemplate("template-id", { tags: ["demo"] })).toEqualTypeOf<
    ReturnType<SandboxClient["runFromTemplate"]>
  >();
  expectTypeOf(
    client.runFromTemplate("template-id", {
      command: ["/bin/sh", "-c", "echo ready"],
      containerImage: "python:3.11",
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["runFromTemplate"]>>();
  expectTypeOf(
    client.runFromTemplate("template-id", {
      containerImage: "python:3.11",
      volumes: [{ mountPath: "/data", name: "data", readOnly: true, volumeId: "vol-123" }],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["runFromTemplate"]>>();
  expectTypeOf(
    client.runFromTemplate("template-id", { placementMode: "cks", placementSpillover: "strict" }),
  ).toEqualTypeOf<ReturnType<SandboxClient["runFromTemplate"]>>();
  void client.runFromTemplate("template-id", {
    // @ts-expect-error template sandboxes do not spill
    placementSpillover: "cks_then_serverless",
  });
  void client.runFromTemplate("template-id", {
    // @ts-expect-error objectStorageAccess is not part of runFromTemplate
    objectStorageAccess: {
      buckets: ["example-bucket"],
      permission: "read-write",
    },
  });
  expectTypeOf(
    client.withSandboxFromTemplate("template-id", async (sandbox) => sandbox.sandboxId),
  ).toEqualTypeOf<Promise<string>>();
  expectTypeOf(
    client.withSandboxFromTemplate("template-id", async (sandbox) => sandbox.sandboxId, {
      tags: ["demo"],
    }),
  ).toEqualTypeOf<Promise<string>>();
  const sandboxRunFromTemplateOptions: SandboxRunFromTemplateOptions = {
    containerImage: "python:3.11",
  };
  expectTypeOf(sandboxRunFromTemplateOptions.containerImage).toEqualTypeOf<string | undefined>();
  expectTypeOf(client.runFromTemplate("template-id", { command: ["/bin/sh"] })).toEqualTypeOf<
    ReturnType<SandboxClient["runFromTemplate"]>
  >();
  // @ts-expect-error positional command is not part of runFromTemplate
  void client.runFromTemplate("template-id", ["/bin/sh"]);
  const composeBytes: SandboxFileContents = new TextEncoder().encode(
    "services:\n  main:\n    image: python:3.11\n",
  );
  const sandboxFileType: SandboxFileType = "compose";
  const sandboxRunFromFileOptions: SandboxRunFromFileOptions = {
    defaultResources: { cpu: "500m", memory: "256Mi" },
    fileType: sandboxFileType,
    imageOverrides: { api: "python:3.12" },
    objectStorageAccess: {
      buckets: ["example-bucket"],
      permission: "read",
    },
    primaryService: "main",
    requestId: "compose-key",
  };
  expectTypeOf(client.runFromFile(composeBytes, sandboxRunFromFileOptions)).toEqualTypeOf<
    ReturnType<SandboxClient["runFromFile"]>
  >();
  expectTypeOf(
    client.runFromFile("./docker-compose.yaml", { primaryService: "main" }),
  ).toEqualTypeOf<ReturnType<SandboxClient["runFromFile"]>>();
  expectTypeOf(
    client.withSandboxFromFile(composeBytes, async (sandbox) => sandbox.sandboxId, {
      primaryService: "main",
    }),
  ).toEqualTypeOf<Promise<string>>();
  void client.runFromFile(composeBytes, {
    // @ts-expect-error volumes are not part of runFromFile
    volumes: [{ mountPath: "/workspace", name: "workspace" }],
    primaryService: "main",
  });
  void client.runFromFile(composeBytes, {
    // @ts-expect-error services are not part of runFromFile
    services: [{ port: 8080 }],
    primaryService: "main",
  });
  void client.runFromFile(composeBytes, {
    // @ts-expect-error buildContexts are not part of runFromFile
    buildContexts: { main: new Uint8Array() },
    primaryService: "main",
  });
  void client.runFromFile(composeBytes, {
    primaryService: "main",
    // @ts-expect-error Compose sandboxes do not spill
    placementSpillover: "serverless_then_cks",
  });
  const sandboxControl: SandboxControl = "container_engine";
  const imagePullCredentials: ImagePullCredentials = {
    name: "ghcr-creds",
    registry: "ghcr.io",
    store: "wandb",
  };
  expectTypeOf(
    client.runFromFile(composeBytes, {
      control: sandboxControl,
      imagePullCredentials: [imagePullCredentials],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["runFromFile"]>>();
  expectTypeOf(client.create({ imagePullCredentials })).toEqualTypeOf<
    ReturnType<SandboxClient["create"]>
  >();
  // @ts-expect-error create takes one imagePullCredentials entry for the primary image
  void client.create({ imagePullCredentials: [imagePullCredentials] });
  // @ts-expect-error control is a closed set of values
  void client.runFromFile(composeBytes, { control: "docker" });
  void client.runFromFile(composeBytes, {
    control: "container_engine",
    // @ts-expect-error imagePullCredentials is a list
    imagePullCredentials,
  });
  expectTypeOf<Sandbox["control"]>().toEqualTypeOf<SandboxControl | undefined>();
  expectTypeOf<SandboxMetadata["control"]>().toEqualTypeOf<SandboxControl | undefined>();
  // @ts-expect-error unspecified is not a supported file type
  void client.runFromFile(composeBytes, { fileType: "unspecified", primaryService: "main" });
  expectTypeOf<SandboxMetadata>().not.toHaveProperty("sourceTemplateId");
  expectTypeOf<SandboxMetadata>().not.toHaveProperty("sourceTemplateRevision");
  expectTypeOf<Sandbox>().not.toHaveProperty("sourceTemplateId");
  expectTypeOf<Sandbox>().not.toHaveProperty("sourceTemplateRevision");
  expectTypeOf(client.run(["echo"])).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(client.fromId("sandbox-id", { dataPlaneMode: "gateway" })).toEqualTypeOf<
    ReturnType<SandboxClient["fromId"]>
  >();
  expectTypeOf(
    client.run(["python", "/workspace/main.py"], {
      mountedFiles: {
        "/workspace/main.py": "print('hello')",
      },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python", "/workspace/main.py"], {
      mountedFiles: [
        {
          content: new Uint8Array([1, 2, 3]),
          path: "/workspace/data.bin",
        },
      ],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python"], {
      resources: {
        cpu: "2",
        memory: "4Gi",
      },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python"], {
      resources: {
        limits: { cpu: "4", memory: "8Gi" },
        requests: { cpu: "1", memory: "1Gi" },
      },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  const gpuSpec: GpuSpec = { count: 1, type: "H100" };
  expectTypeOf(
    client.run(["python"], {
      resources: { cpu: "2", memory: "8Gi", gpu: gpuSpec },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python"], {
      resources: {
        gpu: { count: 1, memoryGb: 80 },
        limits: { cpu: "4" },
        requests: { cpu: "1" },
      },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  void client.run(["python"], {
    resources: {
      limits: { cpu: "4" },
      // @ts-expect-error GPU is set next to requests and limits, not inside them
      requests: { cpu: "1", gpu: { count: 1 } },
    },
  });
  // @ts-expect-error GPU count is required
  const gpuWithoutCount: GpuSpec = { type: "H100" };
  void gpuWithoutCount;
  expectTypeOf(
    client.run(["python"], {
      runnerIds: ["runner-id"],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.create({
      placementMode: "cks",
      placementSpillover: "cks_then_serverless",
      runnerIds: ["runner-id"],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  expectTypeOf<PlacementMode>().toEqualTypeOf<"serverless" | "cks">();
  expectTypeOf<PlacementSpillover>().toEqualTypeOf<
    "strict" | "cks_then_serverless" | "serverless_then_cks"
  >();
  expectTypeOf(
    client.run(["python", "-m", "http.server", "8000"], {
      network: {
        denyEgress: true,
      },
      services: [{ port: 8000 }],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python"], {
      network: {
        egress: [{ dnsName: "pypi.org" }, { dnsName: "*.pypi.org" }],
      },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python", "-m", "http.server", "8000"], {
      services: [
        {
          endpoint: { auth: "open", kind: "https", requestTimeoutSeconds: 120 },
          name: "http",
          port: 8000,
          protocol: "tcp",
          visibility: "public",
        },
      ],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.run(["python3"], {
      services: [
        {
          endpoint: { kind: "tls_passthrough" },
          name: "tls",
          port: 8443,
          visibility: "public",
        },
      ],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  const tags = ["project-demo", "purpose-smoke"] as const satisfies readonly SandboxTag[];
  expectTypeOf(
    client.run(["python"], {
      tags,
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(client.list({ tags })).toEqualTypeOf<Promise<ListSandboxesResult>>();
  expectTypeOf(client.listSandboxes({ tags })).toEqualTypeOf<SandboxList>();
  expectTypeOf(client.listAll({ tags })).toEqualTypeOf<Promise<readonly Sandbox[]>>();
  const listOptions = {
    pageSize: 25,
    showTerminated: true,
    tags,
    timeoutMs: 1_000,
  } as const satisfies SandboxListOptions;
  expectTypeOf(client.listSandboxes(listOptions)).toEqualTypeOf<SandboxList>();
  expectTypeOf(client.listAll(listOptions)).toEqualTypeOf<Promise<readonly Sandbox[]>>();
  expectTypeOf(client.listSandboxes(listOptions).collect()).toEqualTypeOf<
    Promise<readonly Sandbox[]>
  >();
  expectTypeOf(client.listSandboxes(listOptions).byPage()).toEqualTypeOf<
    AsyncIterable<readonly Sandbox[]>
  >();
  const annotations = {
    purpose: "smoke-test",
    team: "platform",
  } as const satisfies SandboxAnnotations;
  expectTypeOf(
    client.run(["python"], {
      annotations,
      waitUntilRunning: false,
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();

  const secret: SecretInput = { store: "wandb-team-secrets", name: "HF_TOKEN" };
  const secrets = [
    secret,
    {
      envVar: "DB_PASS",
      field: "password",
      name: "db-credentials",
      store: "wandb-team-secrets",
    },
  ] as const satisfies Secrets;
  expectTypeOf(
    client.run(["python"], {
      secrets,
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();
  expectTypeOf(
    client.create({
      secrets: [{ store: "wandb-team-secrets", name: "SMOKE_SECRET" }],
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  const fileSystemSnapshot: FileSystemSnapshotOptions = {
    mountPath: "/workspace",
    size: "10Gi",
  };
  const objectStorageAccess: SandboxObjectStorageAccess = {
    buckets: ["example-bucket"],
    permission: "read-write",
  };
  expectTypeOf(
    client.create({
      fileSystemSnapshot,
      objectStorageAccess,
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  expectTypeOf(
    client.create({
      fileSystemSnapshot: {
        mountPath: "/workspace",
        restoreFromSnapshotId: "snap-123",
      },
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  const namedVolumes: readonly ScratchVolumeOptions[] = [
    { mountPath: "/workspace", name: "workspace", size: "10Gi" },
    { mountPath: "/cache", name: "cache" },
  ];
  expectTypeOf(
    client.create({
      volumes: namedVolumes,
    }),
  ).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  const securityContext: SecurityContext = { runAsUser: 1000, seccompProfile: "RuntimeDefault" };
  expectTypeOf(
    client.create({ runtimeClass: "gvisor", securityContext, workingDir: "/workspace" }),
  ).toEqualTypeOf<ReturnType<SandboxClient["create"]>>();
  void client.create({ securityContext: { seccompProfile: "localhost/profiles/audit.json" } });
  expectTypeOf<"RuntimeDefault">().toExtend<SeccompProfile>();
  expectTypeOf<string>().toExtend<SeccompProfile>();
  const registeredVolume: RegisteredVolumeOptions = {
    mountPath: "/data",
    name: "data",
    readOnly: true,
    volumeId: "vol-123",
  };
  // @ts-expect-error readOnly is a registered Volume field, not a scratch field
  void client.create({ volumes: [{ mountPath: "/ws", name: "ws", readOnly: true }] });
  void client.create({
    // @ts-expect-error restoreFromSnapshotId is a scratch field, not a registered Volume field
    volumes: [{ mountPath: "/d", name: "d", restoreFromSnapshotId: "snap", volumeId: "v" }],
  });
  expectTypeOf(client.create({ volumes: [...namedVolumes, registeredVolume] })).toEqualTypeOf<
    ReturnType<SandboxClient["create"]>
  >();
  // @ts-expect-error "unspecified" is not a usable ingress tenant
  void client.create({ network: { ingress: [{ tenant: "unspecified" }] } });
  expectTypeOf(client.list({ volumeIds: ["vol-123"] })).toEqualTypeOf<
    ReturnType<SandboxClient["list"]>
  >();
  expectTypeOf<ObjectStoragePermission>().toEqualTypeOf<"read" | "read-write">();

  const command: string[] = ["echo"];
  expectTypeOf(client.run(command)).toEqualTypeOf<ReturnType<SandboxClient["run"]>>();

  const commandInput: CommandInput = command;
  expectTypeOf(command).toExtend<CommandInput>();

  const endpoint: Endpoint = { auth: "open", kind: "https" };
  const timedEndpoint: HttpsEndpoint = { auth: "open", kind: "https", requestTimeoutSeconds: 120 };
  void timedEndpoint;
  const shareTokenEndpoint: Endpoint = { auth: "share_token", kind: "https" };
  void shareTokenEndpoint;
  const tlsEndpoint: TlsPassthroughEndpoint = { kind: "tls_passthrough" };
  void tlsEndpoint;
  // @ts-expect-error unknown auth is not a supported EndpointAuth
  const tokenEndpoint: Endpoint = { auth: "basic", kind: "https" };
  const stringAuth: string = "open";
  // @ts-expect-error Endpoint.auth does not accept a widened string
  const stringEndpoint: Endpoint = { auth: stringAuth, kind: "https" };
  // @ts-expect-error TLS passthrough does not accept auth
  const tlsWithAuth: Endpoint = { auth: "open", kind: "tls_passthrough" };
  // @ts-expect-error TLS passthrough does not accept requestTimeoutSeconds
  const tlsWithTimeout: Endpoint = { kind: "tls_passthrough", requestTimeoutSeconds: 120 };
  void tokenEndpoint;
  void stringEndpoint;
  void tlsWithAuth;
  void tlsWithTimeout;
  const tlsStatus: TlsPassthroughEndpointStatus = {
    address: "8443-tls-id.example:443",
    kind: "tls_passthrough",
    name: "tls",
    port: 8443,
  };
  void tlsStatus;
  const service: Service = {
    endpoint,
    name: "http",
    port: 8000,
    protocol: "tcp",
    visibility: "public",
  };
  const serviceUrl: ServiceUrl = { name: "http", port: 8000, url: "https://sandbox.example.com" };
  const httpsStatus: HttpsEndpointStatus = {
    auth: "open",
    kind: "https",
    name: "http",
    port: 8000,
    requestTimeoutSeconds: 120,
    url: "https://sandbox.example.com",
  };
  const shareTokenStatus: HttpsEndpointStatus = {
    auth: "share_token",
    kind: "https",
    name: "private",
    port: 8001,
    requestTimeoutSeconds: 120,
    url: "https://private.example.com",
  };
  void shareTokenStatus;
  void httpsStatus;
  const sandboxAnnotations: SandboxAnnotations = { team: "platform" };
  const sandboxTag: SandboxTag = "project-demo";
  const sandboxExposedPort: SandboxExposedPort = { name: "http", port: 8000, protocol: "tcp" };
  const sandboxResourceSpec: SandboxResourceSpec = { cpu: "1", memory: "1Gi" };
  const containerStatus: SandboxContainerStatus = {
    exitCode: 0,
    name: "main",
    restartCount: 0,
    status: "completed",
  };
  const effectiveEgressRule: EffectiveEgressRule = {
    cidr: { cidr: "10.0.0.0/8", exceptCidrs: ["10.1.0.0/16"] },
    ports: [{ endPort: 2000, port: 1000, protocol: "UDP" }],
  };
  const effectiveIngressRule: EffectiveIngressRule = { tenant: "same_org" };
  const sandboxMetadata: SandboxMetadata = {
    attachedVolumeIds: ["vol-1"],
    containerStatuses: [containerStatus],
    dnsEgressNames: ["pypi.org"],
    effectiveEgress: [effectiveEgressRule, { dnsName: "pypi.org" }],
    effectiveIngress: [effectiveIngressRule],
    effectiveRuntimeClass: "gvisor",
    exposedPorts: [sandboxExposedPort],
    resourceLimits: sandboxResourceSpec,
    resourceRequests: sandboxResourceSpec,
    runnerGroupId: "runner-group-id",
    runnerId: "runner-id",
    sandboxId: "sandbox-id",
    serviceAddresses: [tlsStatus],
    serviceEndpoints: [httpsStatus],
    serviceUrls: [serviceUrl],
    startedAt: new Date(),
    status: "running",
    statusReason: "ready",
  };
  const sandboxInfo: SandboxInfo = {
    ...sandboxMetadata,
    status: "running",
  };
  const startSandboxResult: StartSandboxResult = {
    ...sandboxMetadata,
    endpointShareToken: "share-token",
  };
  const networkOptions: NetworkOptions = {
    denyEgress: true,
  };
  const egressRule: EgressRule = { dnsName: "pypi.org" };
  const egressNetwork: NetworkOptions = {
    egress: [egressRule],
  };
  const ingressRule: IngressRule = {
    cidr: { cidr: "203.0.113.0/24" },
    ports: [{ endPort: 9010, port: 9000 }],
  };
  const ingressNetwork: NetworkOptions = { ingress: [ingressRule, { tenant: "same_org" }] };
  expectTypeOf(ingressNetwork).toExtend<NetworkOptions>();
  // @ts-expect-error tenant is a closed set of values
  const badTenant: IngressRule = { tenant: "everyone" };
  void badTenant;
  const everyEgressRule: NetworkOptions = {
    egress: [
      { dnsName: "pypi.org", ports: [{ port: 443, protocol: "TCP" }] },
      { cidr: { cidr: "10.0.0.0/8", exceptCidrs: ["10.1.0.0/16"] }, ports: [{ port: 5432 }] },
      { tenant: "same_user" },
      { any: true, ports: [{ port: 53, protocol: "UDP" }] },
      { selector: { podLabels: { app: "db" }, namespaceLabels: { team: "a" } } },
    ],
  };
  expectTypeOf(everyEgressRule).toExtend<NetworkOptions>();
  expectTypeOf<EgressRule["dnsName"]>().toEqualTypeOf<string | undefined>();
  // @ts-expect-error "unspecified" is a read-back value, not a rule tenant
  const unspecifiedTenant: EgressRule = { tenant: "unspecified" };
  void unspecifiedTenant;
  expectTypeOf(endpoint).toExtend<Endpoint>();
  expectTypeOf(service).toExtend<Service>();
  expectTypeOf(serviceUrl).toExtend<ServiceUrl>();
  expectTypeOf(sandboxAnnotations).toExtend<SandboxAnnotations>();
  expectTypeOf(sandboxTag).toExtend<SandboxTag>();
  expectTypeOf(sandboxExposedPort).toExtend<SandboxExposedPort>();
  expectTypeOf(sandboxResourceSpec).toExtend<SandboxResourceSpec>();
  expectTypeOf(sandboxMetadata).toExtend<SandboxMetadata>();
  expectTypeOf(sandboxInfo).toExtend<SandboxInfo>();
  expectTypeOf(startSandboxResult).toExtend<StartSandboxResult>();
  expectTypeOf(networkOptions).toExtend<NetworkOptions>();
  expectTypeOf(egressNetwork).toExtend<NetworkOptions>();
  expectTypeOf(egressRule).toExtend<EgressRule>();

  const sandbox = await client.run(["echo"]);
  expectTypeOf<EndpointAuth>().toEqualTypeOf<"open" | "share_token">();
  expectTypeOf(sandbox.status).toEqualTypeOf<SandboxStatus | undefined>();
  expectTypeOf(startSandboxResult.endpointShareToken).toEqualTypeOf<string | undefined>();
  expectTypeOf<StartSandboxResult>().toHaveProperty("endpointShareToken");
  expectTypeOf<GetSandboxResult>().not.toHaveProperty("endpointShareToken");
  expectTypeOf<SandboxInfo>().not.toHaveProperty("endpointShareToken");
  expectTypeOf<SandboxMetadata>().not.toHaveProperty("endpointShareToken");
  expectTypeOf(sandbox.endpointShareToken).toEqualTypeOf<string | undefined>();
  expectTypeOf(await sandbox.inspect()).not.toHaveProperty("endpointShareToken");
  expectTypeOf(sandbox.exitCode).toEqualTypeOf<number | undefined>();
  expectTypeOf(sandbox.startedAt).toEqualTypeOf<Date | undefined>();
  expectTypeOf(sandbox.runnerId).toEqualTypeOf<string | undefined>();
  expectTypeOf(sandbox.runnerGroupId).toEqualTypeOf<string | undefined>();
  expectTypeOf(sandbox.serviceUrls).toEqualTypeOf<readonly ServiceUrl[] | undefined>();
  expectTypeOf(sandbox.serviceAddresses).toEqualTypeOf<
    readonly TlsPassthroughEndpointStatus[] | undefined
  >();
  expectTypeOf(sandbox.serviceEndpoints).toEqualTypeOf<
    readonly HttpsEndpointStatus[] | undefined
  >();
  expectTypeOf(httpsStatus.url).toEqualTypeOf<string>();
  expectTypeOf(sandbox.dnsEgressNames).toEqualTypeOf<readonly string[] | undefined>();
  expectTypeOf(sandbox.attachedVolumeIds).toEqualTypeOf<readonly string[] | undefined>();
  expectTypeOf(sandbox.containerStatuses).toEqualTypeOf<
    readonly SandboxContainerStatus[] | undefined
  >();
  expectTypeOf(sandbox.effectiveEgress).toEqualTypeOf<readonly EffectiveEgressRule[] | undefined>();
  expectTypeOf(sandbox.effectiveIngress).toEqualTypeOf<
    readonly EffectiveIngressRule[] | undefined
  >();
  expectTypeOf(sandbox.effectiveRuntimeClass).toEqualTypeOf<string | undefined>();
  expectTypeOf(sandbox.execStats).toEqualTypeOf<SandboxExecStats | undefined>();
  expectTypeOf(sandbox.statusUpdatedAt).toEqualTypeOf<Date | undefined>();
  expectTypeOf<SandboxInfo>().not.toHaveProperty("statusUpdatedAt");
  expectTypeOf<SandboxInfo>().not.toHaveProperty("execStats");
  expectTypeOf(sandbox.exposedPorts).toEqualTypeOf<readonly SandboxExposedPort[] | undefined>();
  expectTypeOf(sandbox.resourceRequests).toEqualTypeOf<SandboxResourceSpec | undefined>();
  expectTypeOf(sandbox.resourceLimits).toEqualTypeOf<SandboxResourceSpec | undefined>();
  expectTypeOf<NonNullable<SandboxResourceSpec["gpu"]>>().toEqualTypeOf<GpuSpec>();
  expectTypeOf(sandbox.statusReason).toEqualTypeOf<string | undefined>();
  expectTypeOf(sandbox.inspect()).toEqualTypeOf<Promise<GetSandboxResult>>();
  expectTypeOf(sandbox.inspect({ timeoutMs: 1 })).toEqualTypeOf<Promise<GetSandboxResult>>();
  expectTypeOf(sandbox.shell()).toEqualTypeOf<Promise<TerminalSession>>();
  expectTypeOf(sandbox.shell({ cols: 80, rows: 24 })).toEqualTypeOf<Promise<TerminalSession>>();
  expectTypeOf(sandbox.commands.run(command)).toEqualTypeOf<
    ReturnType<typeof sandbox.commands.run>
  >();
  expectTypeOf(sandbox.commands.run(command, { check: true })).toEqualTypeOf<
    ReturnType<typeof sandbox.commands.run>
  >();
  // @ts-expect-error bufferedMaxKiB is not part of public ExecOptions
  void sandbox.commands.run(command, { bufferedMaxKiB: 64 });
  // @ts-expect-error bufferedMaxKiB is not part of public ExecOptions
  void sandbox.exec(command, { bufferedMaxKiB: 64 });
  const commandProcess = await sandbox.commands.start(command, { bufferedMaxKiB: 64 });
  expectTypeOf(commandProcess).toExtend<CommandProcess>();
  expectTypeOf(commandProcess.status).toEqualTypeOf<CommandProcessStatus>();
  expectTypeOf(commandProcess.exitCode).toEqualTypeOf<number | undefined>();
  expectTypeOf(commandProcess.poll()).toEqualTypeOf<number | undefined>();
  expectTypeOf(commandProcess.stdout).toEqualTypeOf<CommandOutputStream>();
  expectTypeOf(commandProcess.stderr).toEqualTypeOf<CommandOutputStream>();
  // @ts-expect-error public CommandProcess does not expose stdoutBinary
  void commandProcess.stdoutBinary;
  expectTypeOf(commandProcess.wait()).toEqualTypeOf<
    Promise<Awaited<ReturnType<typeof sandbox.commands.run>>>
  >();
  expectTypeOf(commandProcess.cancel()).toEqualTypeOf<Promise<void>>();
  const commandProcessWithStdin = await sandbox.commands.start(command, { stdin: true });
  expectTypeOf(commandProcessWithStdin).toExtend<CommandProcessWithStdin>();
  expectTypeOf(commandProcessWithStdin.stdin).toEqualTypeOf<CommandInputWriter>();
  expectTypeOf(commandProcessWithStdin.stdin.closed).toEqualTypeOf<boolean>();
  expectTypeOf(commandProcessWithStdin.stdin.write("hello")).toEqualTypeOf<Promise<void>>();
  expectTypeOf(commandProcessWithStdin.stdin.write(new Uint8Array([1]))).toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf(commandProcessWithStdin.stdin.writeln("hello")).toEqualTypeOf<Promise<void>>();
  expectTypeOf(commandProcessWithStdin.stdin.close()).toEqualTypeOf<Promise<void>>();
  const stdinOptions = { stdin: true } satisfies StartCommandOptionsWithStdin;
  expectTypeOf(sandbox.commands.start(command, stdinOptions)).toEqualTypeOf<
    Promise<CommandProcessWithStdin>
  >();
  expectTypeOf(sandbox.commands.start(command, { check: true })).toEqualTypeOf<
    Promise<CommandProcess>
  >();
  // @ts-expect-error binaryOutput is not part of public StartCommandOptions
  void sandbox.commands.start(command, { binaryOutput: true });
  // @ts-expect-error streamStdoutOnly is not part of public StartCommandOptions
  void sandbox.commands.start(command, { streamStdoutOnly: true });
  expectTypeOf(sandbox.exec(command, { check: true })).toEqualTypeOf<Promise<ProcessResult>>();
  const executionError = new CWSandboxExecutionError(await sandbox.commands.run(command));
  expectTypeOf(executionError.result).toEqualTypeOf<ProcessResult | undefined>();
  const terminal = await sandbox.shell();
  expectTypeOf(terminal.command).toEqualTypeOf<Command>();
  expectTypeOf(terminal.exitCode).toEqualTypeOf<number | undefined>();
  expectTypeOf(terminal.output).toEqualTypeOf<AsyncIterable<Uint8Array>>();
  expectTypeOf(terminal.stdin).toEqualTypeOf<CommandInputWriter>();
  expectTypeOf(terminal.status).toEqualTypeOf<CommandProcessStatus>();
  expectTypeOf(terminal.cancel()).toEqualTypeOf<Promise<void>>();
  expectTypeOf(terminal.poll()).toEqualTypeOf<number | undefined>();
  expectTypeOf(terminal.resize(120, 40)).toEqualTypeOf<Promise<void>>();
  expectTypeOf(terminal.wait()).toEqualTypeOf<Promise<TerminalResult>>();
  expectTypeOf(sandbox.files.write("/tmp/a.txt", "hello")).toEqualTypeOf<Promise<void>>();
  const fileWritesRecord: FileWrites = {
    "/tmp/a.txt": "hello",
    "/tmp/b.bin": new Uint8Array([1, 2, 3]),
  };
  const fileWrite: FileWrite = { content: "hello", path: "/tmp/a.txt" };
  const fileWritesArray: FileWrites = [
    fileWrite,
    { content: new Uint8Array([1, 2, 3]), path: "/tmp/b.bin" },
  ];
  const mountedFileContent: MountedFileContent = "print('hello')";
  const mountedFile: MountedFile = { content: mountedFileContent, path: "/workspace/main.py" };
  const mountedFiles: MountedFiles = [mountedFile];
  const resourceRequestsAndLimits: ResourceRequestsAndLimits = {
    limits: { cpu: "2", memory: "2Gi" },
    requests: { cpu: "1", memory: "1Gi" },
  };
  expectTypeOf(sandbox.files.write(fileWritesRecord)).toEqualTypeOf<Promise<void>>();
  expectTypeOf(sandbox.files.write(fileWritesArray, { timeoutMs: 1 })).toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf(sandbox.files.read("/tmp/a.txt")).toEqualTypeOf<Promise<Uint8Array>>();
  expectTypeOf(sandbox.files.read(["/tmp/a.txt", "/tmp/b.bin"])).toEqualTypeOf<
    Promise<FileReadResult>
  >();
  expectTypeOf(sandbox.files.readText("/tmp/a.txt")).toEqualTypeOf<Promise<string>>();
  expectTypeOf(sandbox.files.readText(["/tmp/a.txt", "/tmp/b.txt"])).toEqualTypeOf<
    Promise<FileTextReadResult>
  >();
  expectTypeOf(sandbox.logs.read({ tailLines: 100 })).toEqualTypeOf<Promise<string[]>>();
  expectTypeOf(sandbox.logs.stream({ follow: true })).toEqualTypeOf<Promise<LogStream>>();
  expectTypeOf(sandbox.logs.streamEntries({ timestamps: true })).toEqualTypeOf<
    Promise<LogEntryStream>
  >();
  expectTypeOf(sandbox.logs.streamRaw()).toEqualTypeOf<Promise<LogRawStream>>();
  const logStreamOptions: LogStreamOptions = {
    follow: true,
    resume: { offset: 1n, sessionId: "session-1" },
  };
  const logReadOptions: LogReadOptions = { tailLines: 10 };
  const logResumeCursor: LogResumeCursor = { offset: "1", sessionId: "session-1" };
  const logEntry: LogEntry = { line: "hello\n", offset: "1", sessionId: "session-1" };
  const logRawChunk: LogRawChunk = {
    data: new Uint8Array([1]),
    text: "hello",
  };
  expectTypeOf(logStreamOptions).toExtend<LogStreamOptions>();
  expectTypeOf(logReadOptions).toExtend<LogReadOptions>();
  expectTypeOf(logResumeCursor).toExtend<LogResumeCursor>();
  expectTypeOf(logEntry).toExtend<LogEntry>();
  expectTypeOf(logRawChunk).toExtend<LogRawChunk>();
  expectTypeOf(client.fromId("sandbox-123")).toEqualTypeOf<Promise<typeof sandbox>>();
  expectTypeOf(client.get("sandbox-123")).toEqualTypeOf<Promise<GetSandboxResult>>();
  expectTypeOf(client.get("sandbox-123", { timeoutMs: 1 })).toEqualTypeOf<
    Promise<GetSandboxResult>
  >();
  expectTypeOf(client.list()).toEqualTypeOf<Promise<ListSandboxesResult>>();
  expectTypeOf(client.listSandboxes()).toEqualTypeOf<SandboxList>();
  expectTypeOf(client.listAll()).toEqualTypeOf<Promise<readonly Sandbox[]>>();
  expectTypeOf(client.delete("sandbox-123")).toEqualTypeOf<Promise<void>>();
  expectTypeOf(client.delete("sandbox-123", { missingOk: true })).toEqualTypeOf<Promise<void>>();
  expectTypeOf(client.purge({ tags: ["batch-1"], dryRun: true })).toEqualTypeOf<
    Promise<PurgeResult>
  >();
  expectTypeOf(client.purge({ purgeAll: true })).toEqualTypeOf<Promise<PurgeResult>>();
  expectTypeOf<PurgeResult>().toEqualTypeOf<{
    readonly failedSandboxIds: readonly string[];
    readonly purgeCount: number;
    readonly retryableFailedSandboxIds: readonly string[];
  }>();
  expectTypeOf<PurgeOptions["tags"]>().toEqualTypeOf<readonly string[] | undefined>();
  expectTypeOf(client.deleteSnapshot("snap-123")).toEqualTypeOf<Promise<void>>();
  expectTypeOf(client.deleteSnapshot("snap-123", { missingOk: true })).toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf(client.getSnapshot("snap-123")).toEqualTypeOf<Promise<FileSystemSnapshotResult>>();
  expectTypeOf(client.listSnapshots()).toEqualTypeOf<
    Promise<readonly FileSystemSnapshotResult[]>
  >();
  expectTypeOf(client.listSnapshots({ sourceSandboxId: "sbx-1", state: "ready" })).toEqualTypeOf<
    Promise<readonly FileSystemSnapshotResult[]>
  >();
  expectTypeOf<ResourceScope>().toEqualTypeOf<"user" | "tenant_org">();
  expectTypeOf<FileSystemSnapshotResult["scope"]>().toEqualTypeOf<ResourceScope | undefined>();
  expectTypeOf<FileSystemSnapshotResult["createUserId"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf(sandbox.snapshot({ scope: "user" })).toEqualTypeOf<
    Promise<FileSystemSnapshotResult>
  >();
  expectTypeOf(client.listSnapshots({ scope: "tenant_org" })).toEqualTypeOf<
    Promise<readonly FileSystemSnapshotResult[]>
  >();
  expectTypeOf(sandbox.stop({ snapshotOnStop: true, snapshotScope: "user" })).toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf(sandbox.snapshot()).toEqualTypeOf<Promise<FileSystemSnapshotResult>>();
  expectTypeOf(sandbox.snapshot({ timeoutMs: 1_000 })).toEqualTypeOf<
    Promise<FileSystemSnapshotResult>
  >();

  // @ts-expect-error listSandboxes owns pagination and does not accept pageToken.
  client.listSandboxes({ pageToken: "page-1" });

  // @ts-expect-error listAll owns pagination and does not accept pageToken.
  client.listAll({ pageToken: "page-1" });

  // @ts-expect-error listSnapshots collects all pages and does not accept pageToken.
  client.listSnapshots({ pageToken: "page-1" });

  // @ts-expect-error listSnapshots does not accept pageSize.
  client.listSnapshots({ pageSize: 10 });

  // @ts-expect-error purge needs a selector, so options are required.
  client.purge();

  expectTypeOf(
    client.createNetworkConfig("agent-net", { network: { egress: [{ dnsName: "pypi.org" }] } }),
  ).toEqualTypeOf<Promise<NetworkConfigResult>>();
  expectTypeOf(client.getNetworkConfig("agent-net")).toEqualTypeOf<Promise<NetworkConfigResult>>();
  expectTypeOf(client.listNetworkConfigs({ platformManaged: false })).toEqualTypeOf<
    Promise<readonly NetworkConfigResult[]>
  >();
  expectTypeOf(
    client.updateNetworkConfig("agent-net", { egress: [] }, { etag: "e", updateMask: ["egress"] }),
  ).toEqualTypeOf<Promise<NetworkConfigResult>>();
  expectTypeOf(client.deleteNetworkConfig("agent-net", { missingOk: true })).toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf(sandbox.networkConfigId).toEqualTypeOf<string | undefined>();

  expectTypeOf(client.createVolume("team-data", { source: { managed: {} } })).toEqualTypeOf<
    Promise<VolumeResult>
  >();
  // @ts-expect-error source is required
  void client.createVolume("team-data");
  // @ts-expect-error source is required
  void client.createVolume("team-data", { description: "shared" });
  expectTypeOf(
    client.createVolume("claim-data", {
      source: { pvc: { runnerId: "r", namespace: "ns", claimName: "c" } },
      readOnly: true,
    }),
  ).toEqualTypeOf<Promise<VolumeResult>>();
  expectTypeOf(client.getVolume("team-data")).toEqualTypeOf<Promise<VolumeResult>>();
  expectTypeOf(client.listVolumes({ states: ["ready"] })).toEqualTypeOf<
    Promise<readonly VolumeResult[]>
  >();
  expectTypeOf(client.updateVolume("team-data", { description: "d" })).toEqualTypeOf<
    Promise<VolumeResult>
  >();
  expectTypeOf(client.deleteVolume("team-data", { missingOk: true })).toEqualTypeOf<
    Promise<void>
  >();
  expectTypeOf(client.validateVolume("team-data")).toEqualTypeOf<Promise<VolumeResult>>();
  expectTypeOf(client.waitUntilVolumeReady("team-data", { pollIntervalMs: 500 })).toEqualTypeOf<
    Promise<VolumeResult>
  >();
  expectTypeOf<VolumeResult["source"]>().toEqualTypeOf<VolumeSource | undefined>();
  expectTypeOf<ManagedVolumeSource>().toEqualTypeOf<Record<never, never>>();
  const narrow = (source: VolumeSource): void => {
    if ("pvc" in source) {
      expectTypeOf(source.pvc).toEqualTypeOf<PvcVolumeSource>();
    } else {
      expectTypeOf(source.managed).toEqualTypeOf<ManagedVolumeSource>();
    }
    if (source.pvc) {
      expectTypeOf(source.pvc.claimName).toEqualTypeOf<string>();
    }
  };
  narrow({ managed: {} });
  // @ts-expect-error a source sets pvc or managed, not both.
  narrow({ pvc: { runnerId: "r", namespace: "ns", claimName: "c" }, managed: {} });
  // @ts-expect-error a source must set one arm.
  narrow({});
  expectTypeOf<VolumeState>().toEqualTypeOf<
    "unspecified" | "validating" | "ready" | "error" | "deleting"
  >();
  // @ts-expect-error updateVolume only changes the description.
  client.updateVolume("team-data", { readOnly: true });
  // @ts-expect-error a pvc source is wrapped in its arm.
  client.createVolume("claim-data", { source: { runnerId: "r", namespace: "ns", claimName: "c" } });
  expectTypeOf(sandbox.updateNetwork({ denyIngress: true })).toEqualTypeOf<
    Promise<NetworkConfigResult>
  >();
  expectTypeOf(sandbox.getBuildLogs("api", { timeoutMs: 1_000 })).toEqualTypeOf<
    Promise<BuildLogs>
  >();
  expectTypeOf<BuildLogs["url"]>().toEqualTypeOf<string>();
  expectTypeOf<BuildLogs["expireTime"]>().toEqualTypeOf<Date | undefined>();
  expectTypeOf<BuildLogs["text"]>().toEqualTypeOf<(options?: RequestOptions) => Promise<string>>();
  expectTypeOf<NetworkConfigResult["unsupportedFields"]>().toEqualTypeOf<
    readonly NetworkConfigUnsupportedField[]
  >();
  expectTypeOf<NetworkConfigUpdateField>().toEqualTypeOf<
    "denyEgress" | "denyIngress" | "dnsEgress" | "egress" | "ingress"
  >();
  expectTypeOf<NetworkConfigUnsupportedField>().toEqualTypeOf<"egress" | "ingress">();
  expectTypeOf<NetworkOptions["dnsEgress"]>().toEqualTypeOf<DnsEgressMode | undefined>();
  expectTypeOf(sandbox.effectiveDnsEgress).toEqualTypeOf<DnsEgressMode | undefined>();
  expectTypeOf<SandboxRunOptions["networkConfigId"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<SandboxRunFromTemplateOptions["networkConfigId"]>().toEqualTypeOf<
    string | undefined
  >();

  // @ts-expect-error updateMask is limited to fields NetworkOptions can express.
  client.updateNetworkConfig("agent-net", {}, { updateMask: ["services"] });

  // @ts-expect-error runFromFile cannot bind a NetworkConfig.
  client.runFromFile(composeBytes, { networkConfigId: "agent-net", primaryService: "main" });

  const runnerFilters: ListRunnersOptions = {
    healthyOnly: true,
    minAvailableGpuCount: 1,
    serviceVisibility: "public",
  };
  expectTypeOf(client.listRunners(runnerFilters)).toEqualTypeOf<Promise<readonly RunnerInfo[]>>();
  expectTypeOf(client.getRunner("runner-1", { organizationId: "org-1" })).toEqualTypeOf<
    Promise<RunnerInfo>
  >();
  expectTypeOf<RunnerInfo["resources"]>().toEqualTypeOf<RunnerResources | undefined>();
  expectTypeOf<RunnerInfo["connectedAt"]>().toEqualTypeOf<Date | undefined>();

  // @ts-expect-error getRunner needs the owning organization.
  void client.getRunner("runner-1");

  // @ts-expect-error listRunners collects all pages and does not accept pageToken.
  void client.listRunners({ pageToken: "page-1" });

  expectTypeOf(client.getSnapshotBucketConfig()).toEqualTypeOf<
    Promise<FileSystemSnapshotBucketConfig>
  >();
  expectTypeOf(
    client.setSnapshotBucketConfig({ bucketName: "org-fss", region: "us-east-1" }),
  ).toEqualTypeOf<Promise<FileSystemSnapshotBucketConfig>>();
  expectTypeOf<FileSystemSnapshotBucketMode>().toEqualTypeOf<
    "unspecified" | "cw_managed" | "bring_your_own"
  >();

  // @ts-expect-error setSnapshotBucketConfig needs bucketName ("" for the managed bucket).
  void client.setSnapshotBucketConfig({ region: "us-east-1" });

  expectTypeOf(sandbox.stop({ gracefulShutdownSeconds: 5 })).toEqualTypeOf<Promise<void>>();
  // @ts-expect-error ports is not supported in v1.
  void client.run(["python"], { ports: [8000] });

  // @ts-expect-error s3Mount is not supported in v1.
  void client.run(["python"], { s3Mount: { bucket: "b" } });

  void client.create({
    fileSystemSnapshot: {
      mountPath: "/workspace",
      // @ts-expect-error restore uses restoreFromSnapshotId, not snapshotId.
      snapshotId: "snap-123",
    },
  });

  void client.create({
    fileSystemSnapshot: {
      mountPath: "/workspace",
      // @ts-expect-error convenience snapshot options do not take name.
      name: "workspace",
    },
  });

  // @ts-expect-error profileIds is not supported in v1.
  void client.run(["python"], { profileIds: ["profile-id"] });

  // @ts-expect-error profileNames is not supported in v1.
  void client.run(["python"], { profileNames: ["default"] });

  // @ts-expect-error network.ingressMode is not supported in v1.
  void client.run(["python"], { network: { ingressMode: "public" } });

  // @ts-expect-error network.egressMode is not supported in v1.
  void client.run(["python"], { network: { egressMode: "deny" } });

  // @ts-expect-error network.exposedPorts is not supported in v1.
  void client.run(["python"], { network: { exposedPorts: [8000] } });

  // @ts-expect-error includeStopped is not supported in v1.
  void client.listAll({ includeStopped: true });

  // @ts-expect-error profileIds is not supported in v1.
  void client.listAll({ profileIds: ["profile-id"] });

  // @ts-expect-error profileNames is not supported in v1.
  void client.listAll({ profileNames: ["default"] });

  expectTypeOf(
    sandbox.stop({ requestId: "stop-1", snapshotOnStop: true, waitForSnapshot: false }),
  ).toEqualTypeOf<Promise<void>>();
  expectTypeOf(sandbox.fileSystemSnapshotId).toEqualTypeOf<string | undefined>();
  expectTypeOf(sandbox.stop({ missingOk: true })).toEqualTypeOf<Promise<void>>();
  expectTypeOf(sandbox.delete()).toEqualTypeOf<Promise<void>>();
  expectTypeOf(sandbox.delete({ missingOk: true })).toEqualTypeOf<Promise<void>>();

  const waitTarget: WaitTargetStatus = "completed";
  const waitOptions: WaitOptions = { targetStatus: waitTarget };
  expectTypeOf(waitOptions.targetStatus).toEqualTypeOf<WaitTargetStatus | undefined>();
  const terminalWaitOptions: WaitOptions = { targetStatus: "terminal" };
  expectTypeOf(terminalWaitOptions.targetStatus).toEqualTypeOf<WaitTargetStatus | undefined>();

  // @ts-expect-error Individual failure states are not valid wait targets; use "terminal".
  const invalidWaitOptions: WaitOptions = { targetStatus: "failed" };

  // @ts-expect-error Batch writes receive options as the second argument, not content.
  sandbox.files.write(fileWritesArray, "hello");

  // @ts-expect-error Batch reads only accept arrays, not record inputs.
  sandbox.files.read({ "/tmp/a.txt": true });

  // @ts-expect-error stdin is only present when commands.start receives { stdin: true }.
  commandProcess.stdin.write("hello");

  // @ts-expect-error logs.read is finite and does not accept follow: true.
  sandbox.logs.read({ follow: true });

  void invalidWaitOptions;
  void commandInput;
  void commandProcess;
  void commandProcessWithStdin;
  void executionError;
  void terminal;
  void fileWrite;
  void fileWritesRecord;
  void fileWritesArray;
  void mountedFileContent;
  void mountedFile;
  void mountedFiles;
  void resourceRequestsAndLimits;
  void endpoint;
  void service;
  void serviceUrl;
  void sandboxAnnotations;
  void sandboxExposedPort;
  void sandboxResourceSpec;
  void sandboxMetadata;
  void sandboxInfo;
  void startSandboxResult;
  void sandboxTag;
  void networkOptions;
  void logStreamOptions;
  void logReadOptions;
  void logResumeCursor;
  void logEntry;
  void logRawChunk;
});

test("multi-container types", async () => {
  const mount: VolumeMount = { mountPath: "/workspace", volume: "workspace" };
  const containers: readonly Container[] = [
    { image: "python:3.11", name: "main", primary: true, resources: { cpu: "1" } },
    { args: ["--save", ""], image: "redis:7", name: "cache", resources: { cpu: "1" } },
    { image: "busybox", name: "helper", resources: { cpu: "1" }, volumeMounts: [mount] },
  ];
  const sandbox = await client.create({ containers });
  expectTypeOf(sandbox.containers).toEqualTypeOf<readonly Container[] | undefined>();
  // @ts-expect-error Container.command is a single string; use args for the rest.
  const invalid: Container = { command: ["redis-server"], image: "redis:7" };
  void invalid;

  const fileOptions: FileOptions = { container: "cache", timeoutMs: 1 };
  expectTypeOf(sandbox.files.read("/tmp/a", fileOptions)).toEqualTypeOf<Promise<Uint8Array>>();
  expectTypeOf(sandbox.exec(["hostname"], { container: "cache" })).toEqualTypeOf<
    ReturnType<typeof sandbox.exec>
  >();
  expectTypeOf(sandbox.shell({ container: "cache" })).toEqualTypeOf<Promise<TerminalSession>>();
  expectTypeOf(sandbox.logs.stream({ container: "cache" })).toEqualTypeOf<Promise<LogStream>>();
});

test("display name types", async () => {
  const sandbox = await client.create({ displayName: "my-box" });
  expectTypeOf(sandbox.displayName).toEqualTypeOf<string | undefined>();
  expectTypeOf<SandboxRunFromTemplateOptions["displayName"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<SandboxRunFromFileOptions["displayName"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<GetSandboxResult["displayName"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf<SandboxInfo["displayName"]>().toEqualTypeOf<string | undefined>();
  expectTypeOf(client.fromId("my-box")).toEqualTypeOf<Promise<Sandbox>>();
  expectTypeOf<CWSandboxNameInUseError>().toExtend<CWSandboxTransportError>();
});

test("headless services types", async () => {
  const sandbox = await client.create({ headlessServices: true });
  expectTypeOf(sandbox.headlessServices).toEqualTypeOf<boolean | undefined>();
  expectTypeOf<SandboxRunOptions["headlessServices"]>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<SandboxRunFromTemplateOptions["headlessServices"]>().toEqualTypeOf<
    boolean | undefined
  >();
  expectTypeOf<GetSandboxResult["headlessServices"]>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<SandboxInfo["headlessServices"]>().toEqualTypeOf<boolean | undefined>();
  expectTypeOf<SandboxRunFromFileOptions>().not.toHaveProperty("headlessServices");
});
