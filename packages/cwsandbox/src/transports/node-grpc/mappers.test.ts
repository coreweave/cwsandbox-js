// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { BinaryReader } from "@protobuf-ts/runtime";
import { describe, expect, it } from "vitest";

import { CWSandboxValidationError } from "../../errors.js";
import {
  Control,
  EndpointAuth,
  EndpointKind,
  FileSystemSnapshot,
  PartialSandboxSpec,
  Sandbox as ProtoSandbox,
  SandboxFileType,
  SandboxMode,
  ServiceProtocol,
  SnapshotState,
  SnapshotTrigger,
  State,
  TenantScope,
  Visibility,
  type CreateSandboxFromTemplateRequest,
  type ExecResponse,
} from "./generated/coreweave/sandbox/v1/sandbox.js";
import { Timestamp } from "./generated/google/protobuf/timestamp.js";
import {
  DEFAULT_CONTAINER_IMAGE,
  timeoutMsToSeconds,
  toProtoCreateFromFileRequest,
  toProtoCreateFromTemplateRequest,
  toProtoCreateRequest,
  toProtoExecRequest,
  toProtoListSandboxesRequest,
  toSdkFileSystemSnapshot,
  toSdkGetSandboxResult,
  toSdkListSandboxesResult,
  toSdkProcessResult,
  toSdkSandboxInfo,
  toSdkSandboxStatus,
  toSdkStartSandboxResult,
} from "./mappers.js";

const textEncoder = new TextEncoder();

function execResponse(stdout: string, stderr = "", exitCode = 0): ExecResponse {
  return {
    exitCode,
    stderr: textEncoder.encode(stderr),
    stderrBytesProduced: String(stderr.length),
    stderrTruncated: false,
    stdout: textEncoder.encode(stdout),
    stdoutBytesProduced: String(stdout.length),
    stdoutTruncated: false,
  };
}

function primaryContainer(request: ReturnType<typeof toProtoCreateRequest>) {
  return request.sandbox?.spec?.containers[0];
}

describe("node transport mappers", () => {
  describe("create requests", () => {
    it("preserves a durable create request ID across reconstructed requests", () => {
      const input = { command: ["sleep", "infinity"] as const, requestId: "attempt-123" };
      expect(toProtoCreateRequest(input).requestId).toBe(input.requestId);
      expect(toProtoCreateRequest({ ...input }).requestId).toBe(input.requestId);
    });
    it("maps start commands to the primary container", () => {
      const request = toProtoCreateRequest({
        command: ["python", "-c", "print('hello')"],
        environmentVariables: {
          EXAMPLE: "1",
        },
        timeoutMs: 1,
      });

      expect(request.requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(primaryContainer(request)).toMatchObject({
        args: ["-c", "print('hello')"],
        command: "python",
        environmentVariables: { EXAMPLE: "1" },
        image: DEFAULT_CONTAINER_IMAGE,
        name: "main",
        primary: true,
      });
      expect(request.sandbox?.spec).not.toHaveProperty("primaryContainer");
    });

    it("maps supported create options onto spec and the primary container", () => {
      const request = toProtoCreateRequest({
        annotations: { team: "platform" },
        command: ["python", "-m", "http.server", "8000"],
        environmentVariables: { EXAMPLE: "1" },
        maxLifetimeSeconds: 60,
        mountedFiles: { "/workspace/main.py": "print('hello')" },
        network: { denyEgress: true },
        resources: { cpu: "100m", memory: "128Mi" },
        runnerIds: ["runner-id"],
        services: [{ name: "http", port: 8000, protocol: "tcp" }],
        tags: ["project-demo"],
      });

      expect(request.sandbox?.spec).toMatchObject({
        annotations: { team: "platform" },
        maxLifetimeSeconds: 60,
        mode: SandboxMode.CKS,
        network: { denyEgress: true },
        runnerIds: ["runner-id"],
        tags: ["project-demo"],
      });
      expect(request.sandbox?.spec?.services).toMatchObject([
        {
          name: "http",
          port: 8000,
          protocol: ServiceProtocol.TCP,
        },
      ]);
      expect(primaryContainer(request)).toMatchObject({
        args: ["-m", "http.server", "8000"],
        command: "python",
        environmentVariables: { EXAMPLE: "1" },
        primary: true,
        resourceRequirements: {
          limits: { cpu: "100m", memory: "128Mi" },
          requests: { cpu: "100m", memory: "128Mi" },
        },
      });
      expect(primaryContainer(request)?.files).toHaveLength(1);
    });

    it("maps annotations onto spec annotations", () => {
      const request = toProtoCreateRequest({
        annotations: {
          purpose: "smoke-test",
          team: "platform",
        },
        command: ["python"],
      });

      expect(request.sandbox?.spec?.annotations).toEqual({
        purpose: "smoke-test",
        team: "platform",
      });
    });

    it("maps mounted file array entries onto container files", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        mountedFiles: [
          {
            content: "print('hello')",
            path: "/workspace/main.py",
          },
        ],
      });

      expect(primaryContainer(request)?.files).toEqual([
        {
          content: textEncoder.encode("print('hello')"),
          path: "/workspace/main.py",
        },
      ]);
    });

    it("maps mounted file record entries onto container files", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        mountedFiles: {
          "/workspace/main.py": "print('hello')",
        },
      });

      expect(primaryContainer(request)?.files).toEqual([
        {
          content: textEncoder.encode("print('hello')"),
          path: "/workspace/main.py",
        },
      ]);
    });

    it("maps byte mounted file content without encoding", () => {
      const content = new Uint8Array([1, 2, 3]);
      const request = toProtoCreateRequest({
        command: ["python"],
        mountedFiles: [
          {
            content,
            path: "/workspace/data.bin",
          },
        ],
      });

      expect(primaryContainer(request)?.files).toEqual([
        {
          content,
          path: "/workspace/data.bin",
        },
      ]);
    });

    it("maps flat resources onto matching requests and limits", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        resources: {
          cpu: "2",
          memory: "4Gi",
        },
      });

      expect(primaryContainer(request)?.resourceRequirements).toEqual({
        limits: { cpu: "2", memory: "4Gi" },
        requests: { cpu: "2", memory: "4Gi" },
      });
    });

    it("maps advanced resources onto requests and limits", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        resources: {
          limits: {
            cpu: "4",
            memory: "8Gi",
          },
          requests: {
            cpu: "1",
            memory: "1Gi",
          },
        },
      });

      expect(primaryContainer(request)?.resourceRequirements).toEqual({
        limits: { cpu: "4", memory: "8Gi" },
        requests: { cpu: "1", memory: "1Gi" },
      });
    });

    it("maps flat GPU resources onto both requests and limits", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        resources: { cpu: "2", memory: "8Gi", gpu: { count: 1 } },
      });
      const expected = {
        cpu: "2",
        gpu: { count: "1", selector: { oneofKind: undefined } },
        memory: "8Gi",
      };

      expect(primaryContainer(request)?.resourceRequirements).toEqual({
        limits: expected,
        requests: expected,
      });
    });

    it("maps GPU-only resources", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        resources: { gpu: { count: 2, type: "H100" } },
      });
      const expected = {
        cpu: "",
        gpu: { count: "2", selector: { oneofKind: "type", type: "H100" } },
        memory: "",
      };

      expect(primaryContainer(request)?.resourceRequirements).toEqual({
        limits: expected,
        requests: expected,
      });
    });

    it("maps the GPU next to advanced resources onto both requests and limits", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        resources: {
          gpu: { count: 1, memoryGb: 80 },
          limits: { cpu: "4", memory: "8Gi" },
          requests: { cpu: "1", memory: "1Gi" },
        },
      });
      const gpu = { count: "1", selector: { oneofKind: "memoryGb", memoryGb: "80" } };

      expect(primaryContainer(request)?.resourceRequirements).toEqual({
        limits: { cpu: "4", gpu, memory: "8Gi" },
        requests: { cpu: "1", gpu, memory: "1Gi" },
      });
    });

    it("maps listen-only services", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        services: [{ port: 8000 }],
      });

      expect(request.sandbox?.spec?.services).toMatchObject([
        {
          port: 8000,
          protocol: ServiceProtocol.UNSPECIFIED,
          visibility: Visibility.UNSPECIFIED,
        },
      ]);
    });

    it("maps HTTPS public services onto proto services", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: "open", kind: "https" },
            name: "http",
            port: 8000,
            protocol: "tcp",
            visibility: "public",
          },
        ],
      });

      expect(request.sandbox?.spec?.services).toMatchObject([
        {
          endpoint: {
            auth: EndpointAuth.OPEN,
            kind: EndpointKind.HTTPS,
          },
          name: "http",
          port: 8000,
          protocol: ServiceProtocol.TCP,
          visibility: Visibility.PUBLIC,
        },
      ]);
      expect(request.sandbox?.spec?.services[0]?.endpoint?.requestTimeoutSeconds).toBe(0);
    });

    it("canonicalizes padded and mixed-case HTTPS auth onto proto EndpointAuth", () => {
      const shareToken = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: " SHARE_TOKEN " as never, kind: "https" },
            name: "private",
            port: 8001,
            visibility: "public",
          },
        ],
      });
      const mixedCase = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: "Share_Token" as never, kind: "https" },
            name: "private",
            port: 8001,
            visibility: "public",
          },
        ],
      });
      const open = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: " open " as never, kind: "https" },
            name: "http",
            port: 8000,
            visibility: "public",
          },
        ],
      });

      expect(shareToken.sandbox?.spec?.services[0]?.endpoint?.auth).toBe(EndpointAuth.SHARE_TOKEN);
      expect(mixedCase.sandbox?.spec?.services[0]?.endpoint?.auth).toBe(EndpointAuth.SHARE_TOKEN);
      expect(open.sandbox?.spec?.services[0]?.endpoint?.auth).toBe(EndpointAuth.OPEN);
    });

    it("throws on unexpected HTTPS auth instead of defaulting to OPEN", () => {
      expect(() =>
        toProtoCreateRequest({
          command: ["python"],
          services: [
            {
              endpoint: { auth: "basic" as never, kind: "https" },
              name: "http",
              port: 8000,
              visibility: "public",
            },
          ],
        }),
      ).toThrow(CWSandboxValidationError);
      expect(() =>
        toProtoCreateRequest({
          command: ["python"],
          services: [
            {
              endpoint: { auth: "basic" as never, kind: "https" },
              name: "http",
              port: 8000,
              visibility: "public",
            },
          ],
        }),
      ).toThrow(/auth must be open or share_token/);
    });

    it("maps share-token HTTPS public services onto proto SHARE_TOKEN", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: "share_token", kind: "https" },
            name: "private",
            port: 8001,
            protocol: "tcp",
            visibility: "public",
          },
        ],
      });

      expect(request.sandbox?.spec?.services).toMatchObject([
        {
          endpoint: {
            auth: EndpointAuth.SHARE_TOKEN,
            kind: EndpointKind.HTTPS,
          },
          name: "private",
          port: 8001,
          protocol: ServiceProtocol.TCP,
          visibility: Visibility.PUBLIC,
        },
      ]);
    });

    it("copies a nonzero HTTPS request timeout onto proto EndpointSpec", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        timeoutMs: 45_000,
        services: [
          {
            endpoint: { auth: "open", kind: "https", requestTimeoutSeconds: 120 },
            name: "http-timeout",
            port: 8080,
            visibility: "public",
          },
        ],
      });

      expect(request.sandbox?.spec?.services[0]?.endpoint).toMatchObject({
        auth: EndpointAuth.OPEN,
        kind: EndpointKind.HTTPS,
        requestTimeoutSeconds: 120,
      });
    });

    it("omits proto requestTimeoutSeconds when the endpoint timeout is 0", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: "open", kind: "https", requestTimeoutSeconds: 0 },
            name: "http",
            port: 8000,
            visibility: "public",
          },
        ],
      });

      expect(request.sandbox?.spec?.services[0]?.endpoint?.requestTimeoutSeconds).toBe(0);
    });

    it("maps TLS passthrough public services onto proto services", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { kind: "tls_passthrough" },
            name: "tls",
            port: 8443,
            visibility: "public",
          },
        ],
      });

      expect(request.sandbox?.spec?.services).toMatchObject([
        {
          endpoint: {
            kind: EndpointKind.TLS_PASSTHROUGH,
          },
          name: "tls",
          port: 8443,
          visibility: Visibility.PUBLIC,
        },
      ]);
      expect(request.sandbox?.spec?.services[0]?.endpoint?.auth).toBe(EndpointAuth.UNSPECIFIED);
      expect(request.sandbox?.spec?.services[0]?.endpoint?.requestTimeoutSeconds).toBe(0);
    });

    it("maps mixed HTTPS and TLS services onto proto services", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        services: [
          {
            endpoint: { auth: "open", kind: "https" },
            name: "web",
            port: 8080,
            visibility: "public",
          },
          {
            endpoint: { kind: "tls_passthrough" },
            name: "tls",
            port: 8443,
            visibility: "public",
          },
        ],
      });

      const services = request.sandbox?.spec?.services ?? [];
      expect(services[0]?.endpoint?.kind).toBe(EndpointKind.HTTPS);
      expect(services[0]?.endpoint?.auth).toBe(EndpointAuth.OPEN);
      expect(services[1]?.endpoint?.kind).toBe(EndpointKind.TLS_PASSTHROUGH);
      expect(services[1]?.endpoint?.auth).toBe(EndpointAuth.UNSPECIFIED);
    });

    it("omits network when deny flags are unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: {},
      });

      expect(request.sandbox?.spec?.network).toBeUndefined();
    });

    it("omits network when egress is empty and deny flags are unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: { egress: [] },
      });

      expect(request.sandbox?.spec?.network).toBeUndefined();
    });

    it("maps dnsName egress onto proto network options when deny flags are unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: {
          egress: [{ dnsName: "  PyPI.org " }, { dnsName: "*.pypi.org" }],
        },
      });

      expect(request.sandbox?.spec?.network?.denyEgress).toBeUndefined();
      expect(request.sandbox?.spec?.network?.denyIngress).toBeUndefined();
      expect(request.sandbox?.spec?.network?.egress).toMatchObject([
        {
          destination: { httpsHostname: "pypi.org", oneofKind: "httpsHostname" },
          httpsHostnameExcept: [],
          ports: [],
        },
        {
          destination: { httpsHostname: "*.pypi.org", oneofKind: "httpsHostname" },
          httpsHostnameExcept: [],
          ports: [],
        },
      ]);
    });

    it("maps ingress rules with each source and port ranges", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: {
          ingress: [
            {
              cidr: { cidr: "203.0.113.0/24", exceptCidrs: ["203.0.113.7/32"] },
              ports: [{ port: 8080 }, { endPort: 9010, port: 9000, protocol: "UDP" }],
            },
            { tenant: "same_org" },
            { tenant: "same_user" },
            { any: true },
          ],
        },
      });

      expect(request.sandbox?.spec?.network?.denyIngress).toBeUndefined();
      expect(request.sandbox?.spec?.network?.ingress).toEqual([
        {
          ports: [
            { endPort: 0, port: 8080, protocol: "" },
            { endPort: 9010, port: 9000, protocol: "UDP" },
          ],
          source: {
            cidr: { cidr: "203.0.113.0/24", except: ["203.0.113.7/32"] },
            oneofKind: "cidr",
          },
        },
        { ports: [], source: { oneofKind: "tenant", tenant: TenantScope.SAME_ORG } },
        { ports: [], source: { oneofKind: "tenant", tenant: TenantScope.SAME_USER } },
        { ports: [], source: { any: true, oneofKind: "any" } },
      ]);
    });

    it("omits network when ingress is empty and deny flags are unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: { ingress: [] },
      });

      expect(request.sandbox?.spec?.network).toBeUndefined();
    });

    it("maps deny flags onto proto network options", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: {
          denyEgress: true,
          denyIngress: true,
        },
      });

      expect(request.sandbox?.spec?.network).toMatchObject({
        denyEgress: true,
        denyIngress: true,
      });
    });

    it("preserves explicit false deny flags on proto network options", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        network: {
          denyEgress: false,
          denyIngress: false,
        },
      });

      expect(request.sandbox?.spec?.network).toMatchObject({
        denyEgress: false,
        denyIngress: false,
      });
    });

    it("maps runner IDs onto CKS mode", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        runnerIds: ["runner-id"],
      });

      expect(request.sandbox?.spec?.mode).toBe(SandboxMode.CKS);
      expect(request.sandbox?.spec?.runnerIds).toEqual(["runner-id"]);
    });

    it.each([
      ["serverless", SandboxMode.SERVERLESS],
      ["cks", SandboxMode.CKS],
    ] as const)("maps placementMode %s onto the spec mode", (placementMode, mode) => {
      const request = toProtoCreateRequest({ command: ["python"], placementMode });

      expect(request.sandbox?.spec?.mode).toBe(mode);
      expect(request.sandbox?.spec?.runnerIds).toEqual([]);
    });

    it("maps start tags onto spec tags", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        tags: ["project-demo", "purpose-smoke"],
      });

      expect(request.sandbox?.spec?.tags).toEqual(["project-demo", "purpose-smoke"]);
    });

    it("maps secrets with default envVar to a single secret store", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        secrets: [{ store: "wandb-team-secrets", name: "HF_TOKEN" }],
      });

      expect(primaryContainer(request)?.secretStores).toEqual([
        {
          secrets: [{ envVar: "HF_TOKEN", field: "", path: "HF_TOKEN" }],
          storeName: "wandb-team-secrets",
        },
      ]);
    });

    it("maps optional field and envVar on secrets", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        secrets: [
          {
            envVar: "DB_PASS",
            field: "password",
            name: "db-credentials",
            store: "wandb-team-secrets",
          },
        ],
      });

      expect(primaryContainer(request)?.secretStores).toEqual([
        {
          secrets: [{ envVar: "DB_PASS", field: "password", path: "db-credentials" }],
          storeName: "wandb-team-secrets",
        },
      ]);
    });

    it("groups secrets by store name", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        secrets: [
          { store: "wandb-team-secrets", name: "HF_TOKEN" },
          { store: "other-store", name: "API_KEY" },
          { envVar: "OPENAI_KEY", name: "OPENAI_API_KEY", store: "wandb-team-secrets" },
        ],
      });

      expect(primaryContainer(request)?.secretStores).toEqual([
        {
          secrets: [
            { envVar: "HF_TOKEN", field: "", path: "HF_TOKEN" },
            { envVar: "OPENAI_KEY", field: "", path: "OPENAI_API_KEY" },
          ],
          storeName: "wandb-team-secrets",
        },
        {
          secrets: [{ envVar: "API_KEY", field: "", path: "API_KEY" }],
          storeName: "other-store",
        },
      ]);
    });

    it("maps omitted secrets to an empty secretStores list", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
      });

      expect(primaryContainer(request)?.secretStores).toEqual([]);
    });

    it("maps fileSystemSnapshot onto a workspace scratch volume and primary mount", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        fileSystemSnapshot: {
          mountPath: "/workspace",
          size: "10Gi",
          restoreFromSnapshotId: "snap-123",
        },
      });

      expect(request.sandbox?.spec?.volumes).toEqual([
        {
          name: "workspace",
          source: {
            oneofKind: "scratch",
            scratch: {
              medium: 0,
              restoreFromSnapshotId: "snap-123",
              size: "10Gi",
            },
          },
        },
      ]);
      expect(primaryContainer(request)?.volumeMounts).toEqual([
        {
          mountPath: "/workspace",
          readOnly: false,
          subPath: "",
          volume: "workspace",
        },
      ]);
    });

    it("omits empty restoreFromSnapshotId and size on the scratch volume", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        fileSystemSnapshot: {
          mountPath: "/workspace",
          restoreFromSnapshotId: "",
          size: "",
        },
      });

      expect(request.sandbox?.spec?.volumes?.[0]?.source).toEqual({
        oneofKind: "scratch",
        scratch: {
          medium: 0,
          restoreFromSnapshotId: "",
          size: "",
        },
      });
    });

    it("maps volumes onto named scratch volumes and primary mounts", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        volumes: [
          {
            mountPath: "/workspace",
            name: "workspace",
            size: "10Gi",
          },
          {
            mountPath: "/cache",
            name: "cache",
            restoreFromSnapshotId: "snap-cache",
          },
        ],
      });

      expect(request.sandbox?.spec?.volumes).toEqual([
        {
          name: "workspace",
          source: {
            oneofKind: "scratch",
            scratch: {
              medium: 0,
              restoreFromSnapshotId: "",
              size: "10Gi",
            },
          },
        },
        {
          name: "cache",
          source: {
            oneofKind: "scratch",
            scratch: {
              medium: 0,
              restoreFromSnapshotId: "snap-cache",
              size: "",
            },
          },
        },
      ]);
      expect(primaryContainer(request)?.volumeMounts).toEqual([
        {
          mountPath: "/workspace",
          readOnly: false,
          subPath: "",
          volume: "workspace",
        },
        {
          mountPath: "/cache",
          readOnly: false,
          subPath: "",
          volume: "cache",
        },
      ]);
    });

    it("maps registered volumes onto volumeId sources and primary mounts", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        volumes: [
          { mountPath: "/workspace", name: "workspace" },
          {
            mountPath: "/data",
            name: "data",
            readOnly: true,
            subPath: "team/a",
            volumeId: "vol-1",
          },
          { mountPath: "/models", name: "models", volumeId: "vol-2" },
        ],
      });

      expect(request.sandbox?.spec?.volumes).toEqual([
        {
          name: "workspace",
          source: {
            oneofKind: "scratch",
            scratch: { medium: 0, restoreFromSnapshotId: "", size: "" },
          },
        },
        { name: "data", source: { oneofKind: "volumeId", volumeId: "vol-1" } },
        { name: "models", source: { oneofKind: "volumeId", volumeId: "vol-2" } },
      ]);
      expect(primaryContainer(request)?.volumeMounts).toEqual([
        { mountPath: "/workspace", readOnly: false, subPath: "", volume: "workspace" },
        { mountPath: "/data", readOnly: true, subPath: "team/a", volume: "data" },
        { mountPath: "/models", readOnly: false, subPath: "", volume: "models" },
      ]);
    });

    it("maps objectStorageAccess onto spec", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        objectStorageAccess: {
          buckets: ["bucket-a", "bucket-b"],
          objectPrefix: "tenants/org-abc/cache/",
          permission: "read-write",
        },
      });

      expect(request.sandbox?.spec?.objectStorageAccess).toEqual({
        buckets: ["bucket-a", "bucket-b"],
        objectPrefix: "tenants/org-abc/cache/",
        permission: 2,
      });
    });

    it("maps read objectStorageAccess and omits empty objectPrefix", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        objectStorageAccess: {
          buckets: ["bucket-a"],
          objectPrefix: "",
          permission: "read",
        },
      });

      expect(request.sandbox?.spec?.objectStorageAccess).toEqual({
        buckets: ["bucket-a"],
        objectPrefix: "",
        permission: 1,
      });
    });

    it("omits volumes, mounts, and objectStorageAccess when unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
      });

      expect(request.sandbox?.spec?.volumes).toEqual([]);
      expect(primaryContainer(request)?.volumeMounts).toEqual([]);
      expect(request.sandbox?.spec?.objectStorageAccess).toBeUndefined();
    });

    it("maps runtimeClass, workingDir, and securityContext", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        runtimeClass: "gvisor",
        securityContext: {
          allowPrivilegeEscalation: false,
          capabilitiesAdd: ["SYS_PTRACE"],
          capabilitiesDrop: ["NET_RAW"],
          privileged: false,
          readOnlyRootFilesystem: true,
          runAsGroup: 0,
          runAsUser: 1000,
          seccompProfile: "RuntimeDefault",
        },
        workingDir: "/workspace",
      });

      expect(request.sandbox?.spec?.runtimeClass).toBe("gvisor");
      expect(primaryContainer(request)?.workingDir).toBe("/workspace");
      expect(primaryContainer(request)?.securityContext).toEqual({
        allowPrivilegeEscalation: false,
        capabilitiesAdd: ["SYS_PTRACE"],
        capabilitiesDrop: ["NET_RAW"],
        privileged: false,
        readOnlyRootFilesystem: true,
        runAsGroup: 0,
        runAsUser: 1000,
        seccompProfile: "RuntimeDefault",
      });
    });

    it("treats empty runtimeClass and workingDir as unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        runtimeClass: "",
        workingDir: "",
      });
      const unset = toProtoCreateRequest({ command: ["python"] });

      expect(request.sandbox?.spec?.runtimeClass).toBe(unset.sandbox?.spec?.runtimeClass);
      expect(primaryContainer(request)?.workingDir).toBe(primaryContainer(unset)?.workingDir);
    });

    it("passes a custom seccompProfile through", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        securityContext: { seccompProfile: "localhost/profiles/audit.json" },
      });

      expect(primaryContainer(request)?.securityContext?.seccompProfile).toBe(
        "localhost/profiles/audit.json",
      );
    });

    it("leaves unset securityContext fields unset", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        securityContext: { runAsUser: 1000 },
      });

      expect(primaryContainer(request)?.securityContext).toEqual({
        capabilitiesAdd: [],
        capabilitiesDrop: [],
        runAsUser: 1000,
        seccompProfile: "",
      });
    });

    it("maps imagePullCredentials onto the primary container", () => {
      const request = toProtoCreateRequest({
        command: ["python"],
        imagePullCredentials: {
          field: "token",
          name: "ghcr-creds",
          registry: "ghcr.io",
          store: "wandb",
        },
      });

      expect(primaryContainer(request)?.imagePullCredentials).toEqual({
        credentials: { field: "token", path: "ghcr-creds", storeName: "wandb" },
        registry: "ghcr.io",
      });
    });

    it("omits imagePullCredentials when unset", () => {
      const request = toProtoCreateRequest({ command: ["python"] });

      expect(primaryContainer(request)?.imagePullCredentials).toBeUndefined();
    });

    it("omits runtimeClass, workingDir, and securityContext when unset", () => {
      const request = toProtoCreateRequest({ command: ["python"] });

      expect(request.sandbox?.spec?.runtimeClass).toBe("");
      expect(primaryContainer(request)?.workingDir).toBe("");
      expect(primaryContainer(request)?.securityContext).toBeUndefined();
    });

    it("sends displayName on the sandbox, not the spec", () => {
      const request = toProtoCreateRequest({ command: ["python"], displayName: "my-box" });

      expect(request.sandbox?.displayName).toBe("my-box");
      expect(toProtoCreateRequest({ command: ["python"] }).sandbox?.displayName).toBe("");
    });

    it("sends headlessServices on the spec", () => {
      const spec = (headlessServices?: boolean) =>
        toProtoCreateRequest({
          command: ["python"],
          ...(headlessServices === undefined ? {} : { headlessServices }),
        }).sandbox?.spec;

      expect(spec(true)?.headlessServices).toBe(true);
      expect(spec(false)?.headlessServices).toBe(false);
      expect(spec()?.headlessServices).toBe(false);
    });
  });

  describe("create from template requests", () => {
    const templateId = "11111111-1111-1111-1111-111111111111";

    it("omits overrides entirely when nothing is supplied", () => {
      const request = toProtoCreateFromTemplateRequest({ templateId });

      expect(request.templateId).toBe(templateId);
      expect(request.requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(request.overrides).toBeUndefined();
      expect(overrideFieldNumbers(request)).toEqual([]);
    });

    it("sends displayName on the request without creating overrides", () => {
      const request = toProtoCreateFromTemplateRequest({ templateId, displayName: "my-box" });

      expect(request.displayName).toBe("my-box");
      expect(request.overrides).toBeUndefined();
      expect(toProtoCreateFromTemplateRequest({ templateId }).displayName).toBe("");
    });

    it("sends headlessServices as a present override, including false", () => {
      for (const headlessServices of [true, false]) {
        const request = toProtoCreateFromTemplateRequest({ templateId, headlessServices });

        expect(request.overrides?.headlessServices).toBe(headlessServices);
        expect(overrideFieldNumbers(request)).toEqual([18]);
      }
    });

    it("splits template command argv into proto command and args", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        command: ["/bin/sh", "-c", "echo ready"],
        containerImage: "python:3.11",
      });
      const container = request.overrides?.containers[0];

      expect(container?.command).toBe("/bin/sh");
      expect(container?.args).toEqual(["-c", "echo ready"]);
    });

    it("maps registered volumes onto template volume and mount overrides", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        containerImage: "python:3.11",
        volumes: [{ mountPath: "/data", name: "data", readOnly: true, volumeId: "vol-1" }],
      });

      expect(request.overrides?.volumes).toEqual([
        { name: "data", source: { oneofKind: "volumeId", volumeId: "vol-1" } },
      ]);
      expect(request.overrides?.containers[0]?.volumeMounts).toEqual([
        { mountPath: "/data", readOnly: true, subPath: "", volume: "data" },
      ]);
    });

    it("maps HTTPS public services onto template overrides", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        services: [
          {
            endpoint: { auth: "open", kind: "https" },
            name: "http",
            port: 8000,
            protocol: "tcp",
            visibility: "public",
          },
        ],
      });

      expect(request.overrides?.services).toMatchObject([
        {
          endpoint: {
            auth: EndpointAuth.OPEN,
            kind: EndpointKind.HTTPS,
          },
          name: "http",
          port: 8000,
          protocol: ServiceProtocol.TCP,
          visibility: Visibility.PUBLIC,
        },
      ]);
      expect(request.overrides?.services[0]?.endpoint?.requestTimeoutSeconds).toBe(0);
    });

    it("copies a nonzero HTTPS request timeout onto template service overrides", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        timeoutMs: 45_000,
        services: [
          {
            endpoint: { auth: "open", kind: "https", requestTimeoutSeconds: 120 },
            name: "http-timeout",
            port: 8080,
            visibility: "public",
          },
        ],
      });

      expect(request.overrides?.services[0]?.endpoint).toMatchObject({
        auth: EndpointAuth.OPEN,
        kind: EndpointKind.HTTPS,
        requestTimeoutSeconds: 120,
      });
    });

    it("maps TLS passthrough public services onto template overrides", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        services: [
          {
            endpoint: { kind: "tls_passthrough" },
            name: "tls",
            port: 8443,
            visibility: "public",
          },
        ],
      });

      expect(request.overrides?.services[0]?.endpoint).toMatchObject({
        kind: EndpointKind.TLS_PASSTHROUGH,
      });
      expect(request.overrides?.services[0]?.endpoint?.auth).toBe(EndpointAuth.UNSPECIFIED);
      expect(request.overrides?.services[0]?.endpoint?.requestTimeoutSeconds).toBe(0);
    });

    it("does not serialize an empty containers override when containerImage is omitted", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        tags: ["keep-template-containers"],
      });

      expect(request.overrides?.containers).toEqual([]);
      expect(overrideFieldNumbers(request)).not.toContain(1);
      expect(overrideFieldNumbers(request)).toContain(8);
    });

    it("maps network as a complete message replacement", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        network: { denyEgress: true },
      });

      expect(request.overrides?.network).toMatchObject({ denyEgress: true });
      expect(request.overrides?.network?.denyIngress).toBeUndefined();
      expect(request.overrides?.network?.egress).toEqual([]);
      expect(overrideFieldNumbers(request)).toContain(10);
    });

    it("maps an empty network object as an override, not inherit", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        network: {},
      });

      expect(request.overrides?.network).toBeDefined();
      expect(overrideFieldNumbers(request)).toContain(10);
    });

    it("maps a non-empty annotations map as a full replace", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        annotations: { team: "platform" },
      });

      expect(request.overrides?.annotations).toEqual({ team: "platform" });
      expect(overrideFieldNumbers(request)).toContain(11);
    });

    it("serializes empty top-level collections as no override", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        annotations: {},
        maxLifetimeSeconds: 0,
        runnerIds: [],
        services: [],
        tags: [],
      });

      expect(request.overrides).toBeUndefined();
      expect(overrideFieldNumbers(request)).toEqual([]);
    });

    it("replaces the container list without inheriting omitted fields or credentials", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        containerImage: "python:3.12",
      });
      const container = request.overrides?.containers[0];

      expect(request.overrides?.containers).toHaveLength(1);
      expect(container).toMatchObject({
        args: [],
        command: "",
        environmentVariables: {},
        files: [],
        image: "python:3.12",
        name: "main",
        primary: true,
        secretStores: [],
      });
      expect(container).not.toHaveProperty("imagePullCredentials");
      expect(request.overrides).not.toHaveProperty("primaryContainer");
      expect(overrideFieldNumbers(request)).toContain(1);
      expect(overrideFieldNumbers(request)).not.toContain(2);
      expect(overrideFieldNumbers(request)).not.toContain(3);
      expect(
        PartialSandboxSpec.toBinary(request.overrides ?? PartialSandboxSpec.create()).length,
      ).toBeGreaterThan(0);
    });

    it("maps GPU resources onto the replacement primary container", () => {
      const request = toProtoCreateFromTemplateRequest({
        templateId,
        containerImage: "python:3.12",
        resources: { gpu: { count: 1, type: "A100" } },
      });
      const expected = {
        cpu: "",
        gpu: { count: "1", selector: { oneofKind: "type", type: "A100" } },
        memory: "",
      };

      expect(request.overrides?.containers[0]?.resourceRequirements).toEqual({
        limits: expected,
        requests: expected,
      });
    });

    it("maps supplied container overlay fields onto the replacement container", () => {
      const withVolumes = toProtoCreateFromTemplateRequest({
        templateId,
        containerImage: "python:3.12",
        environmentVariables: { EXAMPLE: "1" },
        mountedFiles: { "/workspace/main.py": "print('hello')" },
        resources: { cpu: "100m", memory: "128Mi" },
        secrets: [{ store: "wandb-team-secrets", name: "HF_TOKEN" }],
        volumes: [
          {
            mountPath: "/workspace",
            name: "workspace",
            size: "10Gi",
          },
        ],
      });
      const volumeContainer = withVolumes.overrides?.containers[0];

      expect(volumeContainer).toMatchObject({
        environmentVariables: { EXAMPLE: "1" },
        image: "python:3.12",
        name: "main",
        resourceRequirements: {
          limits: { cpu: "100m", memory: "128Mi" },
          requests: { cpu: "100m", memory: "128Mi" },
        },
      });
      expect(volumeContainer?.files).toEqual([
        {
          content: textEncoder.encode("print('hello')"),
          path: "/workspace/main.py",
        },
      ]);
      expect(volumeContainer?.secretStores).toEqual([
        {
          secrets: [{ envVar: "HF_TOKEN", field: "", path: "HF_TOKEN" }],
          storeName: "wandb-team-secrets",
        },
      ]);
      expect(volumeContainer?.volumeMounts).toEqual([
        {
          mountPath: "/workspace",
          readOnly: false,
          subPath: "",
          volume: "workspace",
        },
      ]);
      expect(withVolumes.overrides?.volumes).toEqual([
        {
          name: "workspace",
          source: {
            oneofKind: "scratch",
            scratch: {
              medium: 0,
              restoreFromSnapshotId: "",
              size: "10Gi",
            },
          },
        },
      ]);

      const withSnapshot = toProtoCreateFromTemplateRequest({
        templateId,
        containerImage: "python:3.12",
        fileSystemSnapshot: {
          mountPath: "/workspace",
          restoreFromSnapshotId: "snap-123",
          size: "10Gi",
        },
      });
      const snapshotContainer = withSnapshot.overrides?.containers[0];

      expect(withSnapshot.overrides?.volumes).toEqual([
        {
          name: "workspace",
          source: {
            oneofKind: "scratch",
            scratch: {
              medium: 0,
              restoreFromSnapshotId: "snap-123",
              size: "10Gi",
            },
          },
        },
      ]);
      expect(snapshotContainer?.volumeMounts).toEqual([
        {
          mountPath: "/workspace",
          readOnly: false,
          subPath: "",
          volume: "workspace",
        },
      ]);
    });

    it("co-emits CKS mode whenever runnerIds are non-empty", () => {
      const withRunners = toProtoCreateFromTemplateRequest({
        templateId,
        runnerIds: ["runner-id"],
      });
      const withoutRunners = toProtoCreateFromTemplateRequest({
        templateId,
        runnerIds: [],
        tags: ["no-runners"],
      });

      expect(withRunners.overrides?.runnerIds).toEqual(["runner-id"]);
      expect(withRunners.overrides?.mode).toBe(SandboxMode.CKS);
      expect(overrideFieldNumbers(withRunners)).toEqual(expect.arrayContaining([9, 14]));
      expect(withoutRunners.overrides?.runnerIds).toEqual([]);
      expect(withoutRunners.overrides?.mode).toBe(SandboxMode.UNSPECIFIED);
      expect(overrideFieldNumbers(withoutRunners)).not.toContain(9);
      expect(overrideFieldNumbers(withoutRunners)).not.toContain(14);
    });

    it.each([
      ["serverless", SandboxMode.SERVERLESS],
      ["cks", SandboxMode.CKS],
    ] as const)("overrides the template mode with placementMode %s", (placementMode, mode) => {
      const request = toProtoCreateFromTemplateRequest({ templateId, placementMode });

      expect(request.overrides?.mode).toBe(mode);
      expect(overrideFieldNumbers(request)).toEqual([14]);
    });
  });

  describe("create from file requests", () => {
    const compose = textEncoder.encode("services:\n  main:\n    image: python:3.11\n  \n");

    it("maps the v1 request shape and leaves contents unnormalized", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        defaultResources: {
          limits: { cpu: "1", memory: "256Mi" },
          requests: { cpu: "1", memory: "256Mi" },
        },
        imageOverrides: { api: "python:3.12" },
        primaryService: "main",
        runnerIds: ["runner-1"],
        tags: ["from-file"],
      });

      expect(request.type).toBe(SandboxFileType.COMPOSE);
      expect(request.contents).toEqual(compose);
      expect(request.primaryService).toBe("main");
      expect(request.imageOverrides).toEqual({ api: "python:3.12" });
      expect(request.defaultResources?.requests).toMatchObject({ cpu: "1", memory: "256Mi" });
      expect(request.defaultResources?.requests?.gpu).toBeUndefined();
      expect(request.defaultResources?.limits).toMatchObject({ cpu: "1", memory: "256Mi" });
      expect(request.mode).toBe(SandboxMode.CKS);
      expect(request.runnerIds).toEqual(["runner-1"]);
      expect(request.tags).toEqual(["from-file"]);
      expect(request.requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      );
      expect(request.networkIds).toEqual([]);
      expect(request.buildContexts).toEqual({});
    });

    it.each([
      ["serverless", SandboxMode.SERVERLESS],
      ["cks", SandboxMode.CKS],
    ] as const)("maps placementMode %s onto the request mode", (placementMode, mode) => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        placementMode,
        primaryService: "main",
      });

      expect(request.mode).toBe(mode);
      expect(request.runnerIds).toEqual([]);
    });

    it("sends the caller's requestId instead of a generated one", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        primaryService: "main",
        requestId: "caller-key",
      });

      expect(request.requestId).toBe("caller-key");
    });

    it("sends displayName when set", () => {
      const withName = toProtoCreateFromFileRequest({
        contents: compose,
        displayName: "my-box",
        primaryService: "main",
      });
      const withoutName = toProtoCreateFromFileRequest({
        contents: compose,
        primaryService: "main",
      });

      expect(withName.displayName).toBe("my-box");
      expect(withoutName.displayName).toBe("");
    });

    it("omits default resources, image overrides, and CKS mode when unset", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        primaryService: "main",
      });

      expect(request.type).toBe(SandboxFileType.COMPOSE);
      expect(request.defaultResources).toBeUndefined();
      expect(request.imageOverrides).toEqual({});
      expect(request.mode).toBe(SandboxMode.UNSPECIFIED);
      expect(request.runnerIds).toEqual([]);
    });

    it("maps network and object-storage fields", () => {
      const request = toProtoCreateFromFileRequest({
        annotations: { team: "platform" },
        contents: compose,
        maxLifetimeSeconds: 600,
        network: { denyEgress: true },
        objectStorageAccess: {
          buckets: ["example-bucket"],
          permission: "read",
        },
        primaryService: "main",
      });

      expect(request.annotations).toEqual({ team: "platform" });
      expect(request.maxLifetimeSeconds).toBe(600);
      expect(request.network?.denyEgress).toBe(true);
      expect(request.objectStorageAccess?.buckets).toEqual(["example-bucket"]);
    });

    it("leaves control and image pull credentials unset by default", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        primaryService: "main",
      });

      expect(request.control).toBe(Control.UNSPECIFIED);
      expect(request.imagePullCredentials).toEqual([]);
    });

    it("maps container engine control without a primary service", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        control: "container_engine",
      });

      expect(request.control).toBe(Control.CONTAINER_ENGINE);
      expect(request.primaryService).toBe("");
    });

    it("maps explicit platform control", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        control: "platform",
        primaryService: "main",
      });

      expect(request.control).toBe(Control.PLATFORM);
      expect(request.primaryService).toBe("main");
    });

    it("maps image pull credentials in order", () => {
      const request = toProtoCreateFromFileRequest({
        contents: compose,
        control: "container_engine",
        imagePullCredentials: [
          { field: "token", name: "ghcr-creds", registry: "ghcr.io", store: "wandb" },
          { name: "hub-creds", registry: "registry-1.docker.io", store: "wandb" },
        ],
      });

      expect(request.imagePullCredentials).toEqual([
        {
          credentials: { field: "token", path: "ghcr-creds", storeName: "wandb" },
          registry: "ghcr.io",
        },
        {
          credentials: { field: "", path: "hub-creds", storeName: "wandb" },
          registry: "registry-1.docker.io",
        },
      ]);
    });
  });

  describe("create and get responses", () => {
    it("maps reported control and omits the unspecified value", () => {
      const sandbox = (control: Control): ReturnType<typeof ProtoSandbox.create> =>
        ProtoSandbox.create({
          control,
          sandboxId: "sandbox-123",
          status: { state: State.RUNNING },
        });

      expect(toSdkStartSandboxResult(sandbox(Control.CONTAINER_ENGINE)).control).toBe(
        "container_engine",
      );
      expect(toSdkGetSandboxResult(sandbox(Control.PLATFORM)).control).toBe("platform");
      expect(toSdkSandboxInfo(sandbox(Control.CONTAINER_ENGINE)).control).toBe("container_engine");
      expect(toSdkGetSandboxResult(sandbox(Control.UNSPECIFIED))).not.toHaveProperty("control");
      expect(toSdkGetSandboxResult(sandbox(99 as Control)).control).toBe("unspecified");
    });

    it("reads displayName back and omits an empty one", () => {
      const sandbox = (displayName: string): ReturnType<typeof ProtoSandbox.create> =>
        ProtoSandbox.create({
          displayName,
          sandboxId: "sandbox-123",
          status: { state: State.RUNNING },
        });

      expect(toSdkStartSandboxResult(sandbox("my-box")).displayName).toBe("my-box");
      expect(toSdkGetSandboxResult(sandbox("my-box")).displayName).toBe("my-box");
      expect(toSdkSandboxInfo(sandbox("my-box")).displayName).toBe("my-box");
      expect(toSdkGetSandboxResult(sandbox(""))).not.toHaveProperty("displayName");
    });

    it("reads headlessServices back from the spec", () => {
      const sandbox = (headlessServices: boolean): ReturnType<typeof ProtoSandbox.create> =>
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          spec: { headlessServices },
          status: { state: State.RUNNING },
        });

      expect(toSdkStartSandboxResult(sandbox(true)).headlessServices).toBe(true);
      expect(toSdkGetSandboxResult(sandbox(true)).headlessServices).toBe(true);
      expect(toSdkSandboxInfo(sandbox(true)).headlessServices).toBe(true);
      expect(toSdkGetSandboxResult(sandbox(false)).headlessServices).toBe(false);
      expect(
        toSdkGetSandboxResult(ProtoSandbox.create({ sandboxId: "sandbox-123" })),
      ).not.toHaveProperty("headlessServices");
    });

    it("maps create responses to SDK sandbox metadata", () => {
      const result = toSdkStartSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            effectiveResourceRequirements: {
              limits: { cpu: "4", memory: "8Gi" },
              requests: { cpu: "1", memory: "1Gi" },
            },
            runnerId: "runner-id",
            services: [
              {
                name: "http",
                port: 8000,
                protocol: ServiceProtocol.TCP,
                url: "https://sandbox.example.com",
                visibility: Visibility.PUBLIC,
              },
            ],
            startTime: { nanos: 123_000_000, seconds: "1710000000" },
            state: State.RUNNING,
          },
        }),
      );

      expect(result).toEqual({
        exposedPorts: [{ name: "http", port: 8000, protocol: "tcp" }],
        resourceLimits: { cpu: "4", memory: "8Gi" },
        resourceRequests: { cpu: "1", memory: "1Gi" },
        runnerId: "runner-id",
        sandboxId: "sandbox-123",
        serviceUrls: [{ name: "http", port: 8000, url: "https://sandbox.example.com" }],
        startedAt: new Date(1_710_000_000_123),
        status: "running",
      });
    });

    it("maps echoed GPU resources into resource read-back", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            effectiveResourceRequirements: {
              limits: {
                cpu: "2",
                gpu: { count: "1", selector: { oneofKind: "type", type: "H100" } },
                memory: "8Gi",
              },
              requests: {
                cpu: "",
                gpu: { count: "2", selector: { oneofKind: "memoryGb", memoryGb: "80" } },
                memory: "",
              },
            },
            state: State.RUNNING,
          },
        }),
      );

      expect(result.resourceLimits).toEqual({
        cpu: "2",
        gpu: { count: 1, type: "H100" },
        memory: "8Gi",
      });
      expect(result.resourceRequests).toEqual({ gpu: { count: 2, memoryGb: 80 } });
    });

    it("omits an echoed GPU without a positive count", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            effectiveResourceRequirements: {
              limits: {
                cpu: "2",
                gpu: { count: "0", selector: { oneofKind: undefined } },
                memory: "",
              },
            },
            state: State.RUNNING,
          },
        }),
      );

      expect(result.resourceLimits).toEqual({ cpu: "2" });
    });

    it("copies a non-empty create-time endpointShareToken and omits Get/List tokens", () => {
      const shareTokenService = {
        endpoint: {
          auth: EndpointAuth.SHARE_TOKEN,
          kind: EndpointKind.HTTPS,
          url: "https://assigned.example.com",
        },
        name: "http",
        port: 8000,
        visibility: Visibility.PUBLIC,
      };
      const created = toSdkStartSandboxResult(
        ProtoSandbox.create({
          endpointShareToken: "create-only-token",
          sandboxId: "share-token-id",
          status: {
            services: [shareTokenService],
            state: State.RUNNING,
          },
        }),
      );
      const getWithProtoToken = toSdkGetSandboxResult(
        ProtoSandbox.create({
          endpointShareToken: "should-not-leak",
          sandboxId: "share-token-id",
          status: {
            services: [shareTokenService],
            state: State.RUNNING,
          },
        }),
      );
      const listed = toSdkSandboxInfo(
        ProtoSandbox.create({
          endpointShareToken: "should-not-leak",
          sandboxId: "share-token-id",
          status: { state: State.RUNNING },
        }),
      );
      const emptyToken = toSdkStartSandboxResult(
        ProtoSandbox.create({
          endpointShareToken: "",
          sandboxId: "share-token-id",
          status: { state: State.RUNNING },
        }),
      );

      expect(created.endpointShareToken).toBe("create-only-token");
      expect(created.serviceUrls).toEqual([
        { name: "http", port: 8000, url: "https://assigned.example.com" },
      ]);
      expect(getWithProtoToken).not.toHaveProperty("endpointShareToken");
      expect(getWithProtoToken.serviceUrls).toEqual([
        { name: "http", port: 8000, url: "https://assigned.example.com" },
      ]);
      expect(listed).not.toHaveProperty("endpointShareToken");
      expect(emptyToken.endpointShareToken).toBeUndefined();
    });

    it("maps get responses to SDK sandbox metadata", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            runnerGroupId: "runner-group-id",
            runnerId: "runner-id",
            startTime: { nanos: 0, seconds: "1710000000" },
            state: State.FAILED,
            stateReason: "Container failed to start.",
          },
        }),
      );

      expect(result).toEqual({
        runnerGroupId: "runner-group-id",
        runnerId: "runner-id",
        sandboxId: "sandbox-123",
        startedAt: new Date(1_710_000_000_000),
        status: "failed",
        statusReason: "Container failed to start.",
      });
      expect(result).not.toHaveProperty("exitCode");
    });

    it("copies effectiveEgress dns names onto create/get/list metadata", () => {
      const sandbox = ProtoSandbox.create({
        sandboxId: "sandbox-123",
        status: {
          effectiveEgress: [
            {
              destination: { httpsHostname: "pypi.org", oneofKind: "httpsHostname" },
            },
            {
              destination: { httpsHostname: "*.pypi.org", oneofKind: "httpsHostname" },
            },
          ],
          state: State.RUNNING,
        },
      });

      expect(toSdkStartSandboxResult(sandbox).dnsEgressNames).toEqual(["pypi.org", "*.pypi.org"]);
      expect(toSdkGetSandboxResult(sandbox).dnsEgressNames).toEqual(["pypi.org", "*.pypi.org"]);
      expect(toSdkSandboxInfo(sandbox).dnsEgressNames).toEqual(["pypi.org", "*.pypi.org"]);
    });

    it("drops non-dns effectiveEgress rules and omits the field when none remain", () => {
      const mixed = toSdkStartSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            effectiveEgress: [
              { destination: { any: true, oneofKind: "any" } },
              { destination: { httpsHostname: "", oneofKind: "httpsHostname" } },
              { destination: { httpsHostname: "pypi.org", oneofKind: "httpsHostname" } },
            ],
            state: State.RUNNING,
          },
        }),
      );
      const none = toSdkStartSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            effectiveEgress: [{ destination: { any: true, oneofKind: "any" } }],
            state: State.RUNNING,
          },
        }),
      );

      expect(mixed.dnsEgressNames).toEqual(["pypi.org"]);
      expect(none).not.toHaveProperty("dnsEgressNames");
    });

    it("maps full effective egress and ingress rule sets", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            effectiveEgress: [
              { destination: { httpsHostname: "pypi.org", oneofKind: "httpsHostname" } },
              {
                destination: { httpsHostname: "a.example", oneofKind: "httpsHostname" },
                ports: [{ endPort: 0, port: 443, protocol: "tcp" }],
              },
              {
                destination: { httpsHostname: "b.example", oneofKind: "httpsHostname" },
                ports: [{ endPort: 0, port: 8443, protocol: "" }],
              },
              {
                destination: {
                  cidr: { cidr: "10.0.0.0/8", except: ["10.1.0.0/16"] },
                  oneofKind: "cidr",
                },
                ports: [{ endPort: 2000, port: 1000, protocol: "UDP" }],
              },
              { destination: { oneofKind: "cidr", cidr: { cidr: "192.0.2.0/24", except: [] } } },
              { destination: { oneofKind: "tenant", tenant: TenantScope.SAME_ORG } },
              { destination: { oneofKind: "tenant", tenant: 99 as TenantScope } },
              { destination: { any: true, oneofKind: "any" } },
              {
                destination: {
                  oneofKind: "selector",
                  selector: { namespaceLabels: {}, podLabels: { app: "db" } },
                },
              },
              {
                destination: {
                  oneofKind: "selector",
                  selector: { namespaceLabels: { team: "ml" }, podLabels: { app: "db" } },
                },
              },
              { destination: { oneofKind: undefined } },
            ],
            effectiveIngress: [
              {
                ports: [{ endPort: 0, port: 8080, protocol: "" }],
                source: { cidr: { cidr: "0.0.0.0/0", except: [] }, oneofKind: "cidr" },
              },
              { source: { oneofKind: "tenant", tenant: TenantScope.SAME_USER } },
              { source: { any: true, oneofKind: "any" } },
              { source: { oneofKind: undefined } },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(result.effectiveEgress).toEqual([
        { dnsName: "pypi.org" },
        { dnsName: "a.example", ports: [{ port: 443, protocol: "tcp" }] },
        { dnsName: "b.example" },
        {
          cidr: { cidr: "10.0.0.0/8", exceptCidrs: ["10.1.0.0/16"] },
          ports: [{ endPort: 2000, port: 1000, protocol: "UDP" }],
        },
        { cidr: { cidr: "192.0.2.0/24" } },
        { tenant: "same_org" },
        { tenant: "unspecified" },
        { any: true },
        { selector: { podLabels: { app: "db" } } },
        { selector: { namespaceLabels: { team: "ml" }, podLabels: { app: "db" } } },
      ]);
      expect(result.effectiveIngress).toEqual([
        { cidr: { cidr: "0.0.0.0/0" }, ports: [{ port: 8080 }] },
        { tenant: "same_user" },
        { any: true },
      ]);
    });

    it("maps container statuses, runtime class, and attached volumes", () => {
      const result = toSdkSandboxInfo(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            attachedVolumeIds: ["vol-1", "vol-2"],
            containerStatuses: [
              { exitCode: 0, name: "main", restartCount: 0, state: State.RUNNING },
              { exitCode: 3, name: "sidecar", restartCount: 2, state: State.FAILED },
              { exitCode: 0, name: "init", restartCount: 0, state: State.COMPLETED },
              { exitCode: 7, name: "future", restartCount: 1, state: 99 as State },
            ],
            effectiveRuntimeClass: "gvisor",
            state: State.RUNNING,
          },
        }),
      );

      expect(result.containerStatuses).toEqual([
        { name: "main", restartCount: 0, status: "running" },
        { exitCode: 3, name: "sidecar", restartCount: 2, status: "failed" },
        { exitCode: 0, name: "init", restartCount: 0, status: "completed" },
        { name: "future", restartCount: 1, status: "unspecified" },
      ]);
      expect(result.effectiveRuntimeClass).toBe("gvisor");
      expect(result.attachedVolumeIds).toEqual(["vol-1", "vol-2"]);
    });

    it.each([toSdkGetSandboxResult, toSdkStartSandboxResult, toSdkSandboxInfo])(
      "omits absent read-back fields",
      (map) => {
        const result = map(
          ProtoSandbox.create({
            sandboxId: "sandbox-123",
            status: {
              effectiveEgress: [{ destination: { oneofKind: undefined } }],
              effectiveIngress: [{ source: { oneofKind: undefined } }],
              state: State.RUNNING,
            },
          }),
        );

        for (const key of [
          "attachedVolumeIds",
          "containerStatuses",
          "effectiveEgress",
          "effectiveIngress",
          "effectiveRuntimeClass",
        ]) {
          expect(result).not.toHaveProperty(key);
        }
      },
    );

    it("maps get responses with observed exitCode zero", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            exitCode: 0,
            state: State.COMPLETED,
          },
        }),
      );

      expect(result).toEqual({
        exitCode: 0,
        sandboxId: "sandbox-123",
        status: "completed",
      });
    });

    it("maps get responses with observed nonzero exitCode", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            exitCode: 67,
            state: State.COMPLETED,
          },
        }),
      );

      expect(result).toEqual({
        exitCode: 67,
        sandboxId: "sandbox-123",
        status: "completed",
      });
    });

    it("maps get responses with observed FAILED exitCode", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            exitCode: 67,
            state: State.FAILED,
          },
        }),
      );

      expect(result).toEqual({
        exitCode: 67,
        sandboxId: "sandbox-123",
        status: "failed",
      });
    });

    it("maps TLS passthrough addresses and keeps decoy URLs off serviceUrls", () => {
      const result = toSdkStartSandboxResult(
        ProtoSandbox.create({
          sandboxId: "tls-id",
          status: {
            services: [
              {
                endpoint: {
                  address: "8443-tls-id.example:443",
                  kind: EndpointKind.TLS_PASSTHROUGH,
                  url: "https://tls-endpoint-url.example",
                },
                name: "tls",
                port: 8443,
                url: "https://should-not-appear.example",
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.CREATING,
          },
        }),
      );

      expect(result.serviceAddresses).toEqual([
        {
          address: "8443-tls-id.example:443",
          kind: "tls_passthrough",
          name: "tls",
          port: 8443,
        },
      ]);
      expect(result.serviceUrls).toBeUndefined();
    });

    it("maps mixed HTTPS URLs and TLS addresses from status services", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "mixed-id",
          status: {
            services: [
              {
                endpoint: {
                  auth: EndpointAuth.OPEN,
                  kind: EndpointKind.HTTPS,
                  url: "https://assigned.example.com",
                },
                name: "web",
                port: 8080,
                visibility: Visibility.PUBLIC,
              },
              {
                endpoint: {
                  address: "8443-mixed-id.example:443",
                  kind: EndpointKind.TLS_PASSTHROUGH,
                },
                name: "tls",
                port: 8443,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(result.serviceUrls).toEqual([
        { name: "web", port: 8080, url: "https://assigned.example.com" },
      ]);
      expect(result.serviceAddresses).toEqual([
        {
          address: "8443-mixed-id.example:443",
          kind: "tls_passthrough",
          name: "tls",
          port: 8443,
        },
      ]);
    });

    it("omits TLS rows with an empty address from serviceAddresses", () => {
      const result = toSdkSandboxInfo(
        ProtoSandbox.create({
          sandboxId: "tls-id",
          status: {
            services: [
              {
                endpoint: {
                  kind: EndpointKind.TLS_PASSTHROUGH,
                },
                name: "tls",
                port: 8443,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(result.serviceAddresses).toBeUndefined();
    });

    it("proto Get STATE_PREPARING maps to creating and omits an empty TLS address", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "tls-id",
          status: {
            services: [
              {
                endpoint: {
                  kind: EndpointKind.TLS_PASSTHROUGH,
                },
                name: "tls",
                port: 8443,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.PREPARING,
          },
        }),
      );

      expect(result.status).toBe("creating");
      expect(result.serviceAddresses).toBeUndefined();
      expect(result.exposedPorts).toEqual([{ name: "tls", port: 8443 }]);
    });

    it("proto Get STATE_PREPARING with no services maps to creating without ports or addresses", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "tls-id",
          status: {
            state: State.PREPARING,
          },
        }),
      );

      expect(result.status).toBe("creating");
      expect(result.exposedPorts).toBeUndefined();
      expect(result.serviceAddresses).toBeUndefined();
    });

    it("prefers endpoint.url when service.url is empty", () => {
      const result = toSdkStartSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            services: [
              {
                endpoint: {
                  auth: EndpointAuth.OPEN,
                  kind: EndpointKind.HTTPS,
                  url: "https://assigned.example.com",
                },
                name: "http",
                port: 8000,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(result.serviceUrls).toEqual([
        { name: "http", port: 8000, url: "https://assigned.example.com" },
      ]);
    });

    it("maps HTTPS rows with a proto timeout onto serviceEndpoints, including an empty url", () => {
      const withUrl = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "https-id",
          status: {
            services: [
              {
                endpoint: {
                  auth: EndpointAuth.OPEN,
                  kind: EndpointKind.HTTPS,
                  requestTimeoutSeconds: 120,
                  url: "https://assigned.example.com",
                },
                name: "http",
                port: 8000,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );
      const emptyUrl = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "https-id",
          status: {
            services: [
              {
                endpoint: {
                  auth: EndpointAuth.OPEN,
                  kind: EndpointKind.HTTPS,
                  requestTimeoutSeconds: 120,
                },
                name: "http",
                port: 8000,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.COMPLETED,
          },
        }),
      );
      const defaultTimeout = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "https-id",
          status: {
            services: [
              {
                endpoint: {
                  auth: EndpointAuth.OPEN,
                  kind: EndpointKind.HTTPS,
                  url: "https://assigned.example.com",
                },
                name: "http",
                port: 8000,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(withUrl.serviceEndpoints).toEqual([
        {
          auth: "open",
          kind: "https",
          name: "http",
          port: 8000,
          requestTimeoutSeconds: 120,
          url: "https://assigned.example.com",
        },
      ]);
      expect(withUrl.serviceUrls).toEqual([
        { name: "http", port: 8000, url: "https://assigned.example.com" },
      ]);
      expect(emptyUrl.serviceEndpoints).toEqual([
        {
          auth: "open",
          kind: "https",
          name: "http",
          port: 8000,
          requestTimeoutSeconds: 120,
          url: "",
        },
      ]);
      expect(emptyUrl.serviceUrls).toBeUndefined();
      expect(defaultTimeout.serviceEndpoints).toBeUndefined();
      expect(defaultTimeout.serviceUrls).toEqual([
        { name: "http", port: 8000, url: "https://assigned.example.com" },
      ]);
    });

    it("echoes SHARE_TOKEN HTTPS status auth as share_token", () => {
      const result = toSdkGetSandboxResult(
        ProtoSandbox.create({
          sandboxId: "https-id",
          status: {
            services: [
              {
                endpoint: {
                  auth: EndpointAuth.SHARE_TOKEN,
                  kind: EndpointKind.HTTPS,
                  requestTimeoutSeconds: 120,
                  url: "https://assigned.example.com",
                },
                name: "private",
                port: 8001,
                visibility: Visibility.PUBLIC,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(result.serviceEndpoints).toEqual([
        {
          auth: "share_token",
          kind: "https",
          name: "private",
          port: 8001,
          requestTimeoutSeconds: 120,
          url: "https://assigned.example.com",
        },
      ]);
    });

    it("omits unspecified-visibility services from exposedPorts", () => {
      const result = toSdkStartSandboxResult(
        ProtoSandbox.create({
          sandboxId: "sandbox-123",
          status: {
            services: [
              {
                name: "listen",
                port: 8000,
                visibility: Visibility.UNSPECIFIED,
              },
            ],
            state: State.RUNNING,
          },
        }),
      );

      expect(result.exposedPorts).toBeUndefined();
      expect(result.serviceUrls).toBeUndefined();
    });
  });

  describe("exec requests", () => {
    it("maps exec commands to the repeated command field", () => {
      const request = toProtoExecRequest({
        command: ["node", "--version"],
        sandboxId: "sandbox-123",
        timeoutMs: 1500,
      });

      expect(request).toMatchObject({
        command: ["node", "--version"],
        maxOutputBytes: 0,
        sandboxId: "sandbox-123",
      });
    });
  });

  describe("list requests and responses", () => {
    it("maps list filters to the list sandboxes request", () => {
      const request = toProtoListSandboxesRequest({
        pageSize: 10,
        pageToken: "page-1",
        runnerIds: ["runner-id"],
        showTerminated: true,
        status: "running",
        tags: ["tag-a"],
        timeoutMs: 1500,
        volumeIds: ["vol-1", "vol-2"],
      });

      expect(request).toMatchObject({
        pageSize: 10,
        pageToken: "page-1",
        runnerIds: ["runner-id"],
        showTerminated: true,
        state: State.RUNNING,
        tags: ["tag-a"],
        volumeIds: ["vol-1", "vol-2"],
      });
    });

    it("maps list responses to SDK sandbox info", () => {
      const result = toSdkListSandboxesResult({
        nextPageToken: "next-page",
        sandboxes: [
          ProtoSandbox.create({
            sandboxId: "sandbox-123",
            status: {
              runnerGroupId: "runner-group-id",
              runnerId: "runner-id",
              services: [
                {
                  name: "http",
                  port: 8000,
                  protocol: ServiceProtocol.TCP,
                  url: "https://sandbox.example.com",
                  visibility: Visibility.PUBLIC,
                },
              ],
              startTime: { nanos: 0, seconds: "1710000000" },
              state: State.RUNNING,
            },
          }),
        ],
      });

      expect(result).toEqual({
        nextPageToken: "next-page",
        sandboxes: [
          {
            exposedPorts: [{ name: "http", port: 8000, protocol: "tcp" }],
            runnerGroupId: "runner-group-id",
            runnerId: "runner-id",
            sandboxId: "sandbox-123",
            serviceUrls: [{ name: "http", port: 8000, url: "https://sandbox.example.com" }],
            startedAt: new Date(1_710_000_000_000),
            status: "running",
          },
        ],
      });
    });
  });

  describe("exec cwd wrapping", () => {
    it("wraps exec commands with a working directory in a shell command", () => {
      const request = toProtoExecRequest({
        command: ["printf", "hello world"],
        cwd: "/workspace/it's here",
        sandboxId: "sandbox-123",
      });

      expect(request.command).toEqual([
        "/bin/sh",
        "-lc",
        "cd '/workspace/it'\\''s here' && exec 'printf' 'hello world'",
      ]);
    });

    it("quotes exec command args when wrapping with a working directory", () => {
      const request = toProtoExecRequest({
        command: ["printf", "it's ok"],
        cwd: "/workspace",
        sandboxId: "sandbox-123",
      });

      expect(request.command).toEqual([
        "/bin/sh",
        "-lc",
        "cd '/workspace' && exec 'printf' 'it'\\''s ok'",
      ]);
    });
  });

  describe("status, result, and timeout helpers", () => {
    it("maps protobuf status enums to SDK status strings", () => {
      expect(toSdkSandboxStatus(State.RUNNING)).toBe("running");
      expect(toSdkSandboxStatus(State.PREPARING)).toBe("creating");
      expect(toSdkSandboxStatus(State.TERMINATING)).toBe("terminating");
      expect(toSdkSandboxStatus(State.UNSPECIFIED)).toBe("unspecified");
    });

    it("maps exec output bytes to strings", () => {
      const result = toSdkProcessResult(["echo", "hello"], execResponse("hello\n", "", 0));

      expect(result).toEqual({
        command: ["echo", "hello"],
        exitCode: 0,
        failed: false,
        ok: true,
        stderr: "",
        stderrBytes: new Uint8Array(),
        stderrBytesProduced: 0,
        stderrTruncated: false,
        stdout: "hello\n",
        stdoutBytes: textEncoder.encode("hello\n"),
        stdoutBytesProduced: 6,
        stdoutTruncated: false,
      });
    });

    it("converts millisecond timeouts to rounded-up seconds", () => {
      expect(timeoutMsToSeconds(undefined)).toBe(0);
      expect(timeoutMsToSeconds(1)).toBe(1);
      expect(timeoutMsToSeconds(1000)).toBe(1);
      expect(timeoutMsToSeconds(1001)).toBe(2);
    });
  });

  describe("file-system snapshots", () => {
    it("maps READY snapshots and safe sizeBytes", () => {
      expect(
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            fileSystemSnapshotId: "snap-1",
            sizeBytes: "4096",
            state: SnapshotState.READY,
            stateReason: "",
          }),
        ),
      ).toEqual({
        snapshotId: "snap-1",
        sizeBytes: 4096,
        state: "ready",
        trigger: "unspecified",
      });
    });

    it("omits sizeBytes that are empty or not a safe integer", () => {
      expect(
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            fileSystemSnapshotId: "snap-2",
            sizeBytes: "",
            state: SnapshotState.CREATING,
          }),
        ),
      ).toEqual({
        snapshotId: "snap-2",
        state: "creating",
        trigger: "unspecified",
      });
      expect(
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            fileSystemSnapshotId: "snap-3",
            sizeBytes: "9007199254740993",
            state: SnapshotState.READY,
          }),
        ).sizeBytes,
      ).toBeUndefined();
    });

    it("includes sizeBytes of 0 when the READY Get reports it", () => {
      expect(
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            fileSystemSnapshotId: "snap-4",
            sizeBytes: "0",
            state: SnapshotState.READY,
          }),
        ),
      ).toMatchObject({
        sizeBytes: 0,
        snapshotId: "snap-4",
        state: "ready",
      });
    });

    it("leaves unreported or unknown scope unset", () => {
      for (const scope of [0, 999]) {
        const record = toSdkFileSystemSnapshot(FileSystemSnapshot.create({ scope }));
        expect(record.scope).toBeUndefined();
        expect(record.createUserId).toBeUndefined();
      }
    });

    it("maps remaining Get/List fields and omits empty strings", () => {
      const createdAt = Timestamp.create({ nanos: 0, seconds: "1700000000" });
      expect(
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            completeTime: Timestamp.create({ nanos: 0, seconds: "1700000060" }),
            createTime: createdAt,
            fileSystemSnapshotId: "snap-full",
            objectBucket: "org-fss",
            requestId: "req-1",
            sizeBytes: "12",
            sourceSandboxId: "sbx-1",
            sourceVolumeName: "workspace",
            state: SnapshotState.READY,
            stateReason: "ok",
            trigger: SnapshotTrigger.MANUAL,
            updatedAt: Timestamp.create({ nanos: 1_000_000, seconds: "1700000030" }),
          }),
        ),
      ).toEqual({
        completedAt: new Date(1_700_000_060_000),
        createdAt: new Date(1_700_000_000_000),
        objectBucket: "org-fss",
        requestId: "req-1",
        sizeBytes: 12,
        snapshotId: "snap-full",
        sourceSandboxId: "sbx-1",
        sourceVolumeName: "workspace",
        state: "ready",
        stateReason: "ok",
        trigger: "manual",
        updatedAt: new Date(1_700_000_030_001),
      });
    });

    it("throws on unknown trigger values", () => {
      expect(() =>
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            fileSystemSnapshotId: "snap-unknown",
            state: SnapshotState.READY,
            trigger: 99 as SnapshotTrigger,
          }),
        ),
      ).toThrow(/Unhandled snapshot trigger/);
    });

    it("throws on unknown state values", () => {
      expect(() =>
        toSdkFileSystemSnapshot(
          FileSystemSnapshot.create({
            fileSystemSnapshotId: "snap-unknown-state",
            state: 99 as SnapshotState,
          }),
        ),
      ).toThrow(/Unhandled snapshot state/);
    });
  });
});

function overrideFieldNumbers(request: CreateSandboxFromTemplateRequest): number[] {
  const bytes = PartialSandboxSpec.toBinary(request.overrides ?? PartialSandboxSpec.create());
  const reader = new BinaryReader(bytes);
  const fields: number[] = [];
  while (reader.pos < reader.len) {
    const [fieldNo, wireType] = reader.tag();
    fields.push(fieldNo);
    reader.skip(wireType);
  }
  return fields;
}

describe("sandbox discovery metadata", () => {
  it.each([toSdkGetSandboxResult, toSdkStartSandboxResult, toSdkSandboxInfo])(
    "maps tags and creation time",
    (map) => {
      const proto = ProtoSandbox.create({
        sandboxId: "metadata-test",
        spec: { tags: ["team:ml"] },
        status: { state: State.RUNNING, createTime: { seconds: "1700000000", nanos: 123000000 } },
      });
      const result = map(proto);
      expect(result.tags).toEqual(["team:ml"]);
      expect(result.createdAt).toEqual(new Date(1700000000123));
      proto.spec?.tags.push("changed");
      expect(result.tags).toEqual(["team:ml"]);
    },
  );
});
