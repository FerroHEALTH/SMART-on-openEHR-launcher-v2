// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { memoryFiles, testSealText } from "../../../tests/fixtures/test-keys";
import { ConfigError } from "../config/config-error";
import { loadRemoteCdrConfig } from "./config";

const NO_FILES = memoryFiles({});
const DENY = { REMOTE_CDR_DENY_CIDRS: "192.0.2.0/24" } as const;

async function refused(env: Record<string, string>, files = NO_FILES): Promise<ConfigError> {
  try {
    await loadRemoteCdrConfig(env, files);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("expected the configuration to be refused");
}

describe("loadRemoteCdrConfig (docs/architecture.md section 4)", () => {
  it("is off by default, with port 443 and the default limits", async () => {
    const config = await loadRemoteCdrConfig({}, NO_FILES);
    expect(config).toMatchObject({
      mode: "off",
      credentialKeys: undefined,
      allowHosts: undefined,
      maxResponseBytes: 16_777_216,
      checksPerMinute: 10,
      requestsPerMinute: 300,
      trustProxy: false,
    });
    expect([...config.allowedPorts]).toEqual([443]);
  });

  it("treats an empty REMOTE_CDR_MODE as unset", async () => {
    expect((await loadRemoteCdrConfig({ REMOTE_CDR_MODE: "" }, NO_FILES)).mode).toBe("off");
  });

  it("offers open mode without a key", async () => {
    expect((await loadRemoteCdrConfig({ REMOTE_CDR_MODE: "open", ...DENY }, NO_FILES)).mode).toBe(
      "open",
    );
  });

  it("loads the session key from its variable", async () => {
    const config = await loadRemoteCdrConfig(
      { REMOTE_CDR_MODE: "session", REMOTE_CDR_SEAL_KEY: testSealText().trim(), ...DENY },
      NO_FILES,
    );
    expect(config.credentialKeys?.current).toBeDefined();
  });

  it("loads the session key from its file", async () => {
    const config = await loadRemoteCdrConfig(
      { REMOTE_CDR_MODE: "session", REMOTE_CDR_SEAL_KEY_FILE: "/run/secrets/remote", ...DENY },
      memoryFiles({ "/run/secrets/remote": testSealText() }),
    );
    expect(config.credentialKeys?.current).toBeDefined();
  });

  it("parses the allowlist, the denied ranges, the ports and the limits", async () => {
    const config = await loadRemoteCdrConfig(
      {
        REMOTE_CDR_MODE: "open",
        REMOTE_CDR_ALLOW_HOSTS: "CDR.example.test, other.example.org",
        REMOTE_CDR_DENY_CIDRS: "1.1.1.0/24,2606:4700::/32",
        REMOTE_CDR_ALLOWED_PORTS: "443,8443",
        REMOTE_CDR_MAX_RESPONSE_BYTES: "1024",
        REMOTE_CDR_CHECKS_PER_MINUTE: "3",
        REMOTE_CDR_REQUESTS_PER_MINUTE: "30",
      },
      NO_FILES,
    );
    expect(config.allowHosts).toEqual(["cdr.example.test", "other.example.org"]);
    expect(config.denyCidrs.check("1.1.1.9", "ipv4")).toBe(true);
    expect(config.denyCidrs.check("2606:4700::1", "ipv6")).toBe(true);
    expect([...config.allowedPorts]).toEqual([443, 8443]);
    expect(config).toMatchObject({
      maxResponseBytes: 1024,
      checksPerMinute: 3,
      requestsPerMinute: 30,
    });
  });

  it("trusts X-Forwarded-For only when REMOTE_CDR_TRUST_PROXY is true (S2)", async () => {
    const on = await loadRemoteCdrConfig({ REMOTE_CDR_TRUST_PROXY: "true" }, NO_FILES);
    const off = await loadRemoteCdrConfig({ REMOTE_CDR_TRUST_PROXY: "false" }, NO_FILES);
    expect([on.trustProxy, off.trustProxy]).toEqual([true, false]);
  });

  it.each(["open", "session"])(
    "refuses mode %s without REMOTE_CDR_DENY_CIDRS (SSRF R9, N2)",
    async (mode) => {
      const error = await refused({
        REMOTE_CDR_MODE: mode,
        REMOTE_CDR_SEAL_KEY: testSealText().trim(),
      });
      expect(error.message).toContain("REMOTE_CDR_DENY_CIDRS is required");
    },
  );

  it.each([
    [
      "a trust-proxy value that is not true or false",
      { REMOTE_CDR_TRUST_PROXY: "yes" },
      "REMOTE_CDR_TRUST_PROXY",
    ],
    ["an unknown mode", { REMOTE_CDR_MODE: "on" }, "REMOTE_CDR_MODE"],
    ["session without a key", { REMOTE_CDR_MODE: "session" }, "REMOTE_CDR_SEAL_KEY"],
    [
      "a malformed key",
      { REMOTE_CDR_MODE: "session", REMOTE_CDR_SEAL_KEY: "short" },
      "REMOTE_CDR_SEAL_KEY",
    ],
    ["an IP in the allowlist", { REMOTE_CDR_ALLOW_HOSTS: "10.0.0.1" }, "REMOTE_CDR_ALLOW_HOSTS"],
    [
      "a local name in the allowlist",
      { REMOTE_CDR_ALLOW_HOSTS: "cdr.local" },
      "REMOTE_CDR_ALLOW_HOSTS",
    ],
    [
      "an empty allowlist entry",
      { REMOTE_CDR_ALLOW_HOSTS: "a.example.test,," },
      "REMOTE_CDR_ALLOW_HOSTS",
    ],
    ["a malformed range", { REMOTE_CDR_DENY_CIDRS: "1.1.1.0/33" }, "REMOTE_CDR_DENY_CIDRS"],
    ["a range without a prefix", { REMOTE_CDR_DENY_CIDRS: "1.1.1.0" }, "REMOTE_CDR_DENY_CIDRS"],
    ["port 0", { REMOTE_CDR_ALLOWED_PORTS: "0" }, "REMOTE_CDR_ALLOWED_PORTS"],
    ["port 65536", { REMOTE_CDR_ALLOWED_PORTS: "65536" }, "REMOTE_CDR_ALLOWED_PORTS"],
    [
      "a cap that is not a number",
      { REMOTE_CDR_MAX_RESPONSE_BYTES: "1MB" },
      "REMOTE_CDR_MAX_RESPONSE_BYTES",
    ],
    ["a zero rate", { REMOTE_CDR_CHECKS_PER_MINUTE: "0" }, "REMOTE_CDR_CHECKS_PER_MINUTE"],
  ])("refuses %s", async (_name, env, variable) => {
    const error = await refused(env);
    expect(error.kind).toBe("invalid-remote-cdr");
    expect(error.message).toContain(variable);
  });

  it("refuses a remote CDR key that is the launcher's sealing key (R3, C1)", async () => {
    const key = testSealText().trim();
    const error = await refused({
      REMOTE_CDR_MODE: "session",
      REMOTE_CDR_SEAL_KEY: key,
      LAUNCHER_SEAL_KEY: key,
      ...DENY,
    });
    expect(error.message).toContain("LAUNCHER_SEAL_KEY");
    expect(error.message).not.toContain(key);
  });

  it.each([
    ["REMOTE_CDR_SEAL_KEY", "LAUNCHER_SEAL_KEY_PREVIOUS"],
    ["REMOTE_CDR_SEAL_KEY_PREVIOUS", "LAUNCHER_SEAL_KEY"],
    ["REMOTE_CDR_SEAL_KEY_PREVIOUS", "LAUNCHER_SEAL_KEY_PREVIOUS"],
  ])("refuses %s equal to %s (R3, C1, N1)", async (remote, launcher) => {
    const shared = testSealText().trim();
    const other = testSealText().trim();
    const env: Record<string, string> = {
      REMOTE_CDR_MODE: "session",
      REMOTE_CDR_SEAL_KEY: other,
      ...DENY,
      [remote]: shared,
      [launcher]: shared,
    };
    const error = await refused(env);
    expect(error.message).toContain(`${remote} holds the same key as ${launcher}`);
    expect(error.message).not.toContain(shared);
  });

  it("refuses a previous key equal to the current one", async () => {
    const key = testSealText().trim();
    const error = await refused({
      REMOTE_CDR_MODE: "session",
      REMOTE_CDR_SEAL_KEY: key,
      REMOTE_CDR_SEAL_KEY_PREVIOUS: key,
    });
    expect(error.message).toContain("REMOTE_CDR_SEAL_KEY_PREVIOUS");
  });

  it("refuses a key given as a value and a file at once", async () => {
    const error = await refused({
      REMOTE_CDR_MODE: "session",
      REMOTE_CDR_SEAL_KEY: testSealText().trim(),
      REMOTE_CDR_SEAL_KEY_FILE: "/run/secrets/remote",
    });
    expect(error.message).toContain("REMOTE_CDR_SEAL_KEY");
  });

  it("names an unreadable key file by its variable, never its path", async () => {
    const error = await refused({
      REMOTE_CDR_MODE: "session",
      REMOTE_CDR_SEAL_KEY_FILE: "/run/secrets/missing-remote-key",
    });
    expect(error.message).toContain("REMOTE_CDR_SEAL_KEY_FILE cannot be read");
    expect(error.message).not.toContain("missing-remote-key");
  });

  it("never names a key's value in a problem", async () => {
    const bad = "A".repeat(42);
    const error = await refused({ REMOTE_CDR_MODE: "session", REMOTE_CDR_SEAL_KEY: bad });
    expect(error.message).not.toContain(bad);
  });
});
