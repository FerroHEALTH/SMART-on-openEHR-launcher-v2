// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config/config-error";
import { checkPickersAtStartup } from "./check-pickers";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const exitSpy = () =>
  vi.fn((code: number): never => {
    throw new Error(`exit ${code}`);
  });

describe("checkPickersAtStartup", () => {
  it("stops the process with code 1 and the reason when the CDR or the fixture is refused", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const exit = exitSpy();
    const refused = () =>
      Promise.reject(
        new ConfigError("invalid-cdr", "CDR configuration refused: CDR_BASE_URL is required"),
      );

    await expect(checkPickersAtStartup(exit, refused)).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(
      "the launcher cannot start: CDR configuration refused: CDR_BASE_URL is required",
    );
  });

  it("lets the server start when both load", async () => {
    const exit = exitSpy();
    await expect(checkPickersAtStartup(exit, () => Promise.resolve())).resolves.toBeUndefined();
    expect(exit).not.toHaveBeenCalled();
  });

  it("refuses to start with the default loaders when CDR_BASE_URL is unset", async () => {
    vi.stubEnv("CDR_BASE_URL", "");
    vi.stubEnv("CDR_AUTH", "none");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(checkPickersAtStartup(exitSpy())).rejects.toThrow("exit 1");
  });
});
