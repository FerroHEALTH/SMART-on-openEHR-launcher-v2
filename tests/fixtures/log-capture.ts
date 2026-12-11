// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { vi } from "vitest";
import type { LogEvent, Logger } from "../../src/server/log/logger";

/** A logger that keeps the events it is given, for a test to inject. */
export function memoryLogger(): Logger & { readonly events: LogEvent[] } {
  const events: LogEvent[] = [];
  return { events, log: (event) => events.push(event) };
}

/** What the server wrote to standard error while a {@link captureStderr} was active. */
export interface CapturedStderr {
  /** Returns every chunk written so far, joined. */
  text(): string;
  /** Returns each line written so far, parsed as JSON. */
  lines(): Record<string, unknown>[];
}

/**
 * Captures standard error, where the server logger writes, so a test reads the real output.
 *
 * Restore it with `vi.restoreAllMocks()`.
 */
export function captureStderr(): CapturedStderr {
  const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const text = () => write.mock.calls.map(([chunk]) => String(chunk)).join("");
  return {
    text,
    lines: () =>
      text()
        .split("\n")
        .filter((line) => line !== "")
        .map((line): Record<string, unknown> => JSON.parse(line)),
  };
}
