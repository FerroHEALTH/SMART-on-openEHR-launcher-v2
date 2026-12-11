// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { access, mkdir, writeFile } from "node:fs/promises";
import type { TestInfo } from "@playwright/test";
import { e2eRunDirs } from "./run-dirs";

const POLL_MS = 50;

/**
 * Marks `me` as arrived and waits until each of `parties` has arrived too, so journeys in
 * different workers reach a step at the same time.
 *
 * It waits only when the run has two workers or more, and at most `timeoutMs`: a party that runs
 * later in the same worker never arrives. The marks live in the run's keys directory, which the
 * global teardown removes.
 */
export async function meet(
  testInfo: TestInfo,
  me: string,
  parties: readonly string[],
  timeoutMs = 5_000,
): Promise<void> {
  const port = Number(process.env["LAUNCHER_E2E_PORT"]);
  const dir = `${e2eRunDirs(port).keysDir}/meet/${testInfo.repeatEachIndex}-${testInfo.retry}`;
  await mkdir(dir, { recursive: true });
  await writeFile(`${dir}/${me}`, "");
  if (testInfo.config.workers < 2) return;
  const arrived = async (party: string) =>
    access(`${dir}/${party}`).then(
      () => true,
      () => false,
    );
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const all = await Promise.all(parties.map(arrived));
    if (all.every(Boolean)) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}
