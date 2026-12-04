// SPDX-FileCopyrightText: 2026 CoreWeave, Inc.
// SPDX-License-Identifier: BSD-3-Clause
// SPDX-PackageName: cwsandbox

/**
 * Discover the runners visible to your organization before creating sandboxes.
 *
 * Demonstrates:
 * - listRunners with capability and service-visibility filters
 * - client-side capacity filters (minAvailable*), which need live resources
 * - getRunner for one runner, and how runnerIds pins a sandbox to it
 */

import type { RunnerInfo } from "@coreweave/cwsandbox";
import { createSandboxClientFromEnv } from "@coreweave/cwsandbox/node";

const GIB = 1024 ** 3;

function describe(runner: RunnerInfo): string {
  const cpu = (runner.maxCpuMillicores / 1000).toFixed(1);
  const memory = (runner.maxMemoryBytes / GIB).toFixed(1);
  const visibilities = runner.supportedServiceVisibilities.join(", ") || "none";
  return `${runner.runnerId} healthy=${runner.healthy} max=${cpu} vCPU, ${memory} GiB visibilities=${visibilities}`;
}

async function main(): Promise<void> {
  const client = createSandboxClientFromEnv();

  console.log("--- Available runners ---");
  const runners = await client.listRunners();
  for (const runner of runners) {
    console.log(`  ${describe(runner)}`);
  }

  console.log("--- Runners that can serve public endpoints ---");
  for (const runner of await client.listRunners({ serviceVisibility: "public" })) {
    console.log(`  ${runner.runnerId}`);
  }

  console.log("--- Runners with at least 2 vCPU and 4 GiB free ---");
  const roomy = await client.listRunners({
    minAvailableCpuMillicores: 2_000,
    minAvailableMemoryBytes: 4 * GIB,
  });
  for (const runner of roomy) {
    const free = runner.resources;
    console.log(
      `  ${runner.runnerId} running=${free?.runningSandboxes ?? 0} ` +
        `free=${((free?.availableCpuMillicores ?? 0) / 1000).toFixed(1)} vCPU`,
    );
  }

  // Shared runners cannot be pinned; pick one your organization owns.
  const owned = runners.find((runner) => !runner.isShared);
  if (owned === undefined) {
    console.log("No runner your organization owns; sandboxes use the shared pool.");
    return;
  }
  const detail = await client.getRunner(owned.runnerId, {
    organizationId: owned.organizationId,
  });
  console.log(`--- ${describe(detail)} ---`);
  console.log(`Pin a sandbox to it with: client.create({ runnerIds: ["${detail.runnerId}"] })`);
}

await main();
