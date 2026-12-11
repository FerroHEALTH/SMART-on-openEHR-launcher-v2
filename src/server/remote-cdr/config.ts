// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { ConfigError } from "../config/config-error";
import {
  type ReadTextFile,
  readSecret,
  type SecretSource,
  secretSource,
} from "../config/secret-source";
import type { SealingKeys } from "../keys/key-ring";
import { importSealingKey, type SealingKey } from "../keys/sealing-key";
import { hostNameProblem } from "../outbound/public-address";

/**
 * Whether the launcher offers a CDR the developer names (docs/architecture.md section 3.12):
 * `off`, `open` (CDRs that need no credential), or `session` (a credential held in a sealed
 * cookie for the browser session).
 */
export const REMOTE_CDR_MODES = ["off", "open", "session"] as const;

/** One remote CDR mode. */
export type RemoteCdrMode = (typeof REMOTE_CDR_MODES)[number];

/** The `REMOTE_CDR_*` configuration, parsed once at startup. */
export interface RemoteCdrConfig {
  readonly mode: RemoteCdrMode;
  /** The secret-grade key of R3 that seals a remote CDR credential; set in `session` mode. */
  readonly credentialKeys: SealingKeys | undefined;
  /** When set, the only host names a developer may name (OWASP SSRF "Case 1"). */
  readonly allowHosts: readonly string[] | undefined;
  /** Extra address ranges no remote CDR connection reaches, beside the special-purpose ones. */
  readonly denyCidrs: BlockList;
  /** The ports a remote CDR URL may name (SSRF R6). */
  readonly allowedPorts: ReadonlySet<number>;
  /** The most octets the proxy relays of one remote CDR answer (SSRF R13). */
  readonly maxResponseBytes: number;
  /** Compatibility checks per minute per client address (SSRF R15). */
  readonly checksPerMinute: number;
  /** Proxy calls per minute per remote CDR origin, and picker reads per client address (SSRF R15). */
  readonly requestsPerMinute: number;
  /**
   * Whether a reverse proxy appends the client address to `X-Forwarded-For`, so its last hop is
   * the rate-limit key; off by default, when the socket's peer is (S2).
   */
  readonly trustProxy: boolean;
}

const optional = (schema: z.ZodType<string>) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

const count = (what: string) =>
  optional(z.string().regex(/^[1-9][0-9]{0,9}$/, `must be a whole number of ${what}`));

/** The `REMOTE_CDR_*` variables other than the key; an empty value counts as unset. */
export const remoteCdrEnvironmentSchema = z.object({
  REMOTE_CDR_MODE: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(REMOTE_CDR_MODES, { error: "must be off, open or session" }).optional(),
  ),
  REMOTE_CDR_ALLOW_HOSTS: optional(z.string()),
  REMOTE_CDR_DENY_CIDRS: optional(z.string()),
  REMOTE_CDR_ALLOWED_PORTS: optional(z.string()),
  REMOTE_CDR_MAX_RESPONSE_BYTES: count("octets"),
  REMOTE_CDR_CHECKS_PER_MINUTE: count("checks"),
  REMOTE_CDR_REQUESTS_PER_MINUTE: count("requests"),
  REMOTE_CDR_TRUST_PROXY: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(["true", "false"], { error: "must be true or false" }).optional(),
  ),
});

function list(value: string | undefined): string[] {
  return value === undefined ? [] : value.split(",").map((entry) => entry.trim());
}

function parseHosts(value: string | undefined, problems: string[]): string[] | undefined {
  if (value === undefined) return undefined;
  const hosts = list(value).map((host) => host.toLowerCase());
  for (const host of hosts) {
    const problem = host === "" ? "an entry is empty" : hostNameProblem(host, []);
    if (problem !== undefined) problems.push(`REMOTE_CDR_ALLOW_HOSTS: ${problem}`);
  }
  return hosts;
}

function parseCidrs(value: string | undefined, problems: string[]): BlockList {
  const blocks = new BlockList();
  for (const entry of list(value)) {
    const match = /^([^/]+)\/(\d{1,3})$/.exec(entry);
    const address = match?.[1] ?? "";
    const family = isIP(address);
    const prefix = Number(match?.[2] ?? "-1");
    if (family === 0 || prefix > (family === 4 ? 32 : 128)) {
      problems.push(`REMOTE_CDR_DENY_CIDRS: ${entry || "an empty entry"} is not an address/prefix`);
      continue;
    }
    blocks.addSubnet(address, prefix, family === 4 ? "ipv4" : "ipv6");
  }
  return blocks;
}

function parsePorts(value: string | undefined, problems: string[]): Set<number> {
  if (value === undefined) return new Set([443]);
  const ports = new Set<number>();
  for (const entry of list(value)) {
    const port = /^[1-9][0-9]{0,4}$/.test(entry) ? Number(entry) : 0;
    if (port < 1 || port > 65_535) {
      problems.push(`REMOTE_CDR_ALLOWED_PORTS: ${entry || "an empty entry"} is not a port`);
    } else {
      ports.add(port);
    }
  }
  return ports;
}

async function keyFrom(
  source: Exclude<SecretSource, { kind: "unset" }>,
  readTextFile: ReadTextFile,
  problems: string[],
): Promise<SealingKey | undefined> {
  let text: string;
  try {
    text = await readSecret(source, readTextFile);
  } catch {
    // NOTE: no specification governs this: our own design; the problem is reported, not swallowed,
    // and names the variable only, so a path or value never reaches a log line.
    problems.push(`${source.variable} cannot be read`);
    return undefined;
  }
  try {
    return await importSealingKey(text, source.variable);
  } catch {
    problems.push(
      `${source.variable} must hold 32 random bytes as one line of unpadded base64url (43 characters)`,
    );
    return undefined;
  }
}

async function launcherSealKids(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
): Promise<Map<string, string>> {
  const kids = new Map<string, string>();
  for (const name of ["LAUNCHER_SEAL_KEY", "LAUNCHER_SEAL_KEY_PREVIOUS"]) {
    const source = secretSource(env, name);
    if (!source.ok || source.value.kind === "unset") continue;
    // NOTE: the launcher's own configuration check reports a bad LAUNCHER_SEAL_KEY*; here a key
    // that cannot be read has no kid to compare, so its problems are not repeated.
    const kid = (await keyFrom(source.value, readTextFile, []))?.kid;
    if (kid !== undefined) kids.set(kid, name);
  }
  return kids;
}

async function credentialKeys(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
  mode: RemoteCdrMode,
  problems: string[],
): Promise<SealingKeys | undefined> {
  const current = secretSource(env, "REMOTE_CDR_SEAL_KEY");
  const previous = secretSource(env, "REMOTE_CDR_SEAL_KEY_PREVIOUS");
  if (!current.ok) problems.push(current.error);
  if (!previous.ok) problems.push(previous.error);
  if (!current.ok || !previous.ok) return undefined;
  if (current.value.kind === "unset") {
    if (mode === "session") {
      problems.push(
        "REMOTE_CDR_MODE is session, so REMOTE_CDR_SEAL_KEY or REMOTE_CDR_SEAL_KEY_FILE is required: it seals the CDR credentials developers enter",
      );
    }
    return undefined;
  }
  const key = await keyFrom(current.value, readTextFile, problems);
  const old =
    previous.value.kind === "unset"
      ? undefined
      : await keyFrom(previous.value, readTextFile, problems);
  if (key === undefined) return undefined;
  // NOTE: docs/architecture.md section 3.8 (R3, C1): a remote CDR key is never a sealing key,
  // current or previous (N1).
  const launcherKids = await launcherSealKids(env, readTextFile);
  for (const [remoteKey, variable] of [
    [key, current.value.variable],
    [old, previous.value.kind === "unset" ? undefined : previous.value.variable],
  ] as const) {
    const same = remoteKey === undefined ? undefined : launcherKids.get(remoteKey.kid);
    if (same !== undefined && variable !== undefined) {
      problems.push(
        `${variable} holds the same key as ${same}: the remote CDR key must be its own`,
      );
    }
  }
  if (old !== undefined && old.kid === key.kid) {
    problems.push("REMOTE_CDR_SEAL_KEY_PREVIOUS holds the same key as REMOTE_CDR_SEAL_KEY");
  }
  return old === undefined ? { current: key } : { current: key, previous: old };
}

/**
 * Loads the `REMOTE_CDR_*` configuration: the mode (default `off`), the credential key, the host
 * allowlist, the extra denied ranges, the ports (default 443), the response cap and the rate
 * limits (docs/architecture.md section 4).
 *
 * Every problem is collected into one error and no message names a key's value.
 *
 * @throws {@link ConfigError} `invalid-remote-cdr` when a variable is refused.
 */
export async function loadRemoteCdrConfig(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
): Promise<RemoteCdrConfig> {
  const parsed = remoteCdrEnvironmentSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`);
    throw new ConfigError("invalid-remote-cdr", problems.join("; "), { problems });
  }
  const vars = parsed.data;
  const mode = vars.REMOTE_CDR_MODE ?? "off";
  const problems: string[] = [];
  const allowHosts = parseHosts(vars.REMOTE_CDR_ALLOW_HOSTS, problems);
  const denyCidrs = parseCidrs(vars.REMOTE_CDR_DENY_CIDRS, problems);
  // NOTE: docs/architecture.md section 3.12, SSRF R9 (N2): the host's own networks are not all
  // special-purpose ranges, so an operator names them before a remote CDR is reachable.
  if (mode !== "off" && vars.REMOTE_CDR_DENY_CIDRS === undefined) {
    problems.push(
      `REMOTE_CDR_MODE is ${mode}, so REMOTE_CDR_DENY_CIDRS is required: name the networks of the host and its cloud that no remote CDR connection may reach`,
    );
  }
  const allowedPorts = parsePorts(vars.REMOTE_CDR_ALLOWED_PORTS, problems);
  const keys = await credentialKeys(env, readTextFile, mode, problems);
  if (problems.length > 0) {
    throw new ConfigError("invalid-remote-cdr", problems.join("; "), { problems });
  }
  return {
    mode,
    credentialKeys: keys,
    allowHosts,
    denyCidrs,
    allowedPorts,
    maxResponseBytes: Number(vars.REMOTE_CDR_MAX_RESPONSE_BYTES ?? "16777216"),
    checksPerMinute: Number(vars.REMOTE_CDR_CHECKS_PER_MINUTE ?? "10"),
    requestsPerMinute: Number(vars.REMOTE_CDR_REQUESTS_PER_MINUTE ?? "300"),
    trustProxy: vars.REMOTE_CDR_TRUST_PROXY === "true",
  };
}
