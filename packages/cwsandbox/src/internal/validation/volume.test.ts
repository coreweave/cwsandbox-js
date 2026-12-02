// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: Apache-2.0
// SPDX-PackageName: cwsandbox

import { describe, expect, it } from "vitest";

import { CWSandboxValidationError } from "../../errors.js";
import type { CreateVolumeOptions, VolumeSource } from "../../public/volume.js";
import {
  validateCreateVolumeOptions,
  validateDeleteVolumeOptions,
  validateListVolumesOptions,
  validateUpdateVolumeOptions,
  validateVolumeId,
  validateWaitUntilVolumeReadyOptions,
} from "./volume.js";

const claim = { runnerId: "runner-1", namespace: "ml", claimName: "data" } as const;
const pvc: VolumeSource = { pvc: claim };

describe("volume validation", () => {
  it("requires a non-empty volumeId", () => {
    expect(() => validateVolumeId("team-data")).not.toThrow();
    expect(() => validateVolumeId("")).toThrow(CWSandboxValidationError);
    expect(() => validateVolumeId("   ")).toThrow(CWSandboxValidationError);
    expect(() => validateVolumeId(undefined as unknown as string)).toThrow(
      CWSandboxValidationError,
    );
  });

  it("accepts a managed or complete pvc source", () => {
    expect(() => validateCreateVolumeOptions({ source: { managed: {} } })).not.toThrow();
    expect(() => validateCreateVolumeOptions({ source: pvc })).not.toThrow();
    expect(() =>
      validateCreateVolumeOptions({ source: { pvc: { ...claim, subPath: "datasets/v1" } } }),
    ).not.toThrow();
  });

  it.each([
    [{}, /source is required/],
    [{ source: {} }, /exactly one of pvc or managed/],
    [{ source: { pvc: claim, managed: {} } }, /exactly one of pvc or managed/],
    [{ source: "managed" }, /source must be an object/],
    [{ source: { managed: "yes" } }, /source.managed must be an object/],
    [{ source: { pvc: { runnerId: "", namespace: "ml", claimName: "data" } } }, /runnerId/],
    [{ source: { pvc: { runnerId: "r", namespace: " ", claimName: "data" } } }, /namespace/],
    [{ source: { pvc: { runnerId: "r", namespace: "ml" } } }, /claimName/],
    [{ source: { pvc: { ...claim, subPath: "/abs" } } }, /subPath/],
    [{ source: { pvc: { ...claim, subPath: "a/../b" } } }, /subPath/],
    [{ source: { pvc: { ...claim, subPath: "" } } }, /subPath/],
    [{ source: { managed: {} }, readOnly: "yes" }, /readOnly/],
    [{ source: { managed: {} }, description: 1 }, /description/],
    [{ source: { managed: {} }, requestId: " " }, /requestId/],
    [{ source: { managed: {} }, timeoutMs: -1 }, /timeoutMs/],
  ])("rejects create options %j", (options, message) => {
    expect(() => validateCreateVolumeOptions(options as unknown as CreateVolumeOptions)).toThrow(
      message,
    );
  });

  it("checks list filters", () => {
    expect(() =>
      validateListVolumesOptions({ states: ["ready", "validating"], runnerIds: ["r1"] }),
    ).not.toThrow();
    expect(() =>
      validateListVolumesOptions({ states: ["READY"] as unknown as readonly "ready"[] }),
    ).toThrow(/states entries/);
    expect(() =>
      validateListVolumesOptions({ states: "ready" as unknown as readonly "ready"[] }),
    ).toThrow(/states must be an array/);
    expect(() => validateListVolumesOptions({ runnerIds: [""] })).toThrow(/runnerIds entries/);
  });

  it("checks update, delete, and wait options", () => {
    expect(() => validateUpdateVolumeOptions({ description: "x" })).not.toThrow();
    expect(() =>
      validateUpdateVolumeOptions({ description: 1 } as unknown as { description: string }),
    ).toThrow(/description/);
    expect(() => validateDeleteVolumeOptions({ missingOk: true, force: false })).not.toThrow();
    expect(() => validateDeleteVolumeOptions({ force: "no" as unknown as boolean })).toThrow(
      /force/,
    );
    expect(() => validateWaitUntilVolumeReadyOptions({ pollIntervalMs: 500 })).not.toThrow();
    expect(() => validateWaitUntilVolumeReadyOptions({ pollIntervalMs: 0 })).toThrow(
      /pollIntervalMs/,
    );
  });
});
