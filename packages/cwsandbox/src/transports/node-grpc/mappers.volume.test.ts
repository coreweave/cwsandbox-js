// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import { Volume, VolumeLocality, VolumeState } from "./generated/coreweave/sandbox/v1/volume.js";
import { Timestamp } from "./generated/google/protobuf/timestamp.js";
import {
  toProtoCreateVolumeRequest,
  toProtoListVolumesRequest,
  toProtoUpdateVolumeRequest,
  toSdkVolume,
} from "./mappers.js";

describe("Volume mappers", () => {
  it("sends the managed source as an empty oneof arm", () => {
    const request = toProtoCreateVolumeRequest({
      description: "shared",
      requestId: "req-1",
      source: { managed: {} },
      volumeId: "team-data",
    });

    expect(request.volume?.volumeId).toBe("team-data");
    expect(request.volume?.spec?.source).toEqual({ oneofKind: "managed", managed: {} });
    expect(request.volume?.spec?.readOnly).toBe(false);
    expect(request.volume?.spec?.description).toBe("shared");
    expect(request.requestId).toBe("req-1");
  });

  it("generates a request id when none is given", () => {
    const request = toProtoCreateVolumeRequest({ source: { managed: {} }, volumeId: "v" });
    expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sends a pvc source with every field", () => {
    const request = toProtoCreateVolumeRequest({
      readOnly: true,
      source: {
        pvc: { runnerId: "runner-1", namespace: "ml", claimName: "data", subPath: "datasets" },
      },
      volumeId: "claim-data",
    });

    expect(request.volume?.spec?.source).toEqual({
      oneofKind: "pvc",
      pvc: { claimName: "data", namespace: "ml", runnerId: "runner-1", subPath: "datasets" },
    });
    expect(request.volume?.spec?.readOnly).toBe(true);
  });

  it("maps list filters onto proto enums", () => {
    const request = toProtoListVolumesRequest({
      pageToken: "p2",
      runnerIds: ["r1"],
      states: ["ready", "deleting"],
    });

    expect(request.pageToken).toBe("p2");
    expect(request.runnerIds).toEqual(["r1"]);
    expect(request.states).toEqual([VolumeState.READY, VolumeState.DELETING]);
  });

  it("updates only the description with an explicit mask", () => {
    const request = toProtoUpdateVolumeRequest({ description: "renamed", volumeId: "team-data" });

    expect(request.volumeId).toBe("team-data");
    expect(request.volume?.spec?.description).toBe("renamed");
    expect(request.updateMask?.paths).toEqual(["spec.description"]);
  });

  it("reads a managed volume back", () => {
    const createTime = Timestamp.fromDate(new Date("2026-12-01T18:00:00Z"));
    const volume = toSdkVolume(
      Volume.create({
        volumeId: "team-data",
        spec: { source: { oneofKind: "managed", managed: {} }, readOnly: false, description: "d" },
        status: {
          state: VolumeState.READY,
          stateReason: "",
          locality: VolumeLocality.GLOBAL,
          createTime,
          updateTime: createTime,
          lastValidatedTime: createTime,
          accessModes: [],
          capacity: "",
          attachedSandboxCount: 2,
        },
      }),
    );

    expect(volume).toEqual({
      volumeId: "team-data",
      source: { managed: {} },
      readOnly: false,
      description: "d",
      state: "ready",
      locality: "global",
      accessModes: [],
      attachedSandboxCount: 2,
      createdAt: new Date("2026-12-01T18:00:00Z"),
      updatedAt: new Date("2026-12-01T18:00:00Z"),
      lastValidatedAt: new Date("2026-12-01T18:00:00Z"),
    });
  });

  it("reads a pvc volume with reason, capacity, and access modes", () => {
    const volume = toSdkVolume(
      Volume.create({
        volumeId: "claim-data",
        spec: {
          source: {
            oneofKind: "pvc",
            pvc: { runnerId: "runner-1", namespace: "ml", claimName: "data", subPath: "" },
          },
          readOnly: true,
          description: "",
        },
        status: {
          state: VolumeState.ERROR,
          stateReason: "claim not found",
          locality: VolumeLocality.CLUSTER_LOCAL,
          accessModes: ["ReadWriteMany"],
          capacity: "1Ti",
          attachedSandboxCount: 0,
        },
      }),
    );

    expect(volume.source).toEqual({
      pvc: { runnerId: "runner-1", namespace: "ml", claimName: "data" },
    });
    expect(volume.source !== undefined && "pvc" in volume.source).toBe(true);
    expect(volume).toMatchObject({
      readOnly: true,
      state: "error",
      stateReason: "claim not found",
      locality: "clusterLocal",
      accessModes: ["ReadWriteMany"],
      capacity: "1Ti",
    });
    expect(volume).not.toHaveProperty("createdAt");
  });

  it("leaves source and status fields out when the backend reports none", () => {
    const volume = toSdkVolume(Volume.create({ volumeId: "bare" }));

    expect(volume).toEqual({
      volumeId: "bare",
      readOnly: false,
      description: "",
      state: "unspecified",
      locality: "unspecified",
      accessModes: [],
      attachedSandboxCount: 0,
    });
  });
});
