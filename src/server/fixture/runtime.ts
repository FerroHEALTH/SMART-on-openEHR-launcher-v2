// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { readFile } from "node:fs/promises";
import bundledFixture from "../../../fixtures/ferroehr-sandbox.json";
import { loadFixture } from "./load";
import type { LaunchFixture } from "./schema";

let fixture: Promise<LaunchFixture> | undefined;

/**
 * Returns the process's launch fixture, loaded on the first call.
 *
 * The startup plugin calls it before the server serves a request, so a refused fixture stops
 * the server at startup.
 *
 * @throws {@link ConfigError} `invalid-fixture` when the fixture is refused.
 */
export function getFixture(): Promise<LaunchFixture> {
  fixture ??= loadFixture(process.env, (path) => readFile(path, "utf8"), bundledFixture);
  return fixture;
}
