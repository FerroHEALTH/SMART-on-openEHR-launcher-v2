// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Agent } from "node:http";
import { inspect } from "node:util";
import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import { ConfigError } from "../config/config-error";
import { readSecret, type SecretSource, secretSource } from "../config/secret-source";
import { type ItsRestVersion, SUPPORTED_ITS_REST_VERSIONS } from "./its-rest-version";
import {
  cdrTrustAgent,
  parseCaBundle,
  plaintextBasicReach,
  privateOnlyAgent,
  type Resolver,
} from "./trust";

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

const REDACTED = "[CDR credential redacted]";

/**
 * Where the CDR password came from: the variable itself, the file it names, or `remote` for a
 * credential a developer entered for a CDR they named (docs/architecture.md section 3.12).
 */
export type CdrPasswordVariable = "CDR_PASSWORD" | "CDR_PASSWORD_FILE" | "remote";

/**
 * Holds the `Authorization` header value the launcher sends to the configured CDR.
 *
 * The value leaves only through {@link CdrCredential.header}; `toString`, `toJSON` and Node's
 * `inspect` print a placeholder, so a logged or serialised configuration never carries it.
 */
export class CdrCredential {
  readonly #header: string;

  /** The variable the password came from, so a refusal names the one to fix. */
  readonly passwordVariable: CdrPasswordVariable;

  constructor(header: string, passwordVariable: CdrPasswordVariable) {
    this.#header = header;
    this.passwordVariable = passwordVariable;
  }

  /** Returns the `Authorization` header value. */
  header(): string {
    return this.#header;
  }

  /**
   * Returns every form of the secret a CDR could echo: the header value, its credential part and,
   * for Basic, the decoded `user:password` and the password alone, each also JSON-escaped and
   * URL-encoded; the proxy removes each from what it relays.
   */
  echoForms(): readonly string[] {
    const space = this.#header.indexOf(" ");
    const token = space < 0 ? this.#header : this.#header.slice(space + 1);
    const forms = [this.#header, token];
    if (this.#header.toLowerCase().startsWith("basic ")) {
      const pair = Buffer.from(token, "base64").toString("utf8");
      const password = pair.slice(pair.indexOf(":") + 1);
      // NOTE: no specification governs this: our own design; no minimum password length, since the
      // sandbox's demo login is published, so redacting a short one exposes nothing secret.
      for (const plain of [pair, password]) {
        forms.push(plain, JSON.stringify(plain).slice(1, -1), encodeURIComponent(plain));
      }
    }
    return [...new Set(forms.filter((form) => form.length > 0))];
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }

  [inspect.custom](): string {
    return REDACTED;
  }
}

/** The configured CDR the pickers and the proxy read. */
export interface CdrConfig {
  /** The ITS-REST root, ending in `/v1` with no trailing slash. */
  readonly baseUrl: string;
  /** The credential, or `null` for `CDR_AUTH=none`. */
  readonly credential: CdrCredential | null;
  /** The longest the launcher waits for one CDR answer, in milliseconds. */
  readonly requestTimeoutMs: number;
  /** The longest the launcher waits for a connection to the CDR, in milliseconds. */
  readonly connectTimeoutMs: number;
  /** A further prefix the CDR writes in `Location` and `meta._href`, or `null`. */
  readonly publicBaseUrl: string | null;
  /** The most octets the proxy buffers of one CDR answer. */
  readonly maxResponseBytes: number;
  /** The most octets the proxy reads of one request body. */
  readonly maxRequestBytes: number;
  /** Whether the CDR serves the ADL 2 template endpoints. */
  readonly adl2Templates: boolean;
  /** Whether the CDR serves stored queries. */
  readonly storedQueries: boolean;
  /**
   * How messages name a CDR the developer named ("the CDR at cdr.example.org"); unset for the
   * configured CDR, whose messages name the `CDR_*` variables to change.
   */
  readonly label?: string | undefined;
  /** The longest a remote CDR may take to send its response headers (SSRF R12); unset otherwise. */
  readonly headersTimeoutMs?: number | undefined;
  /**
   * The agent that opens every connection: the guarded agent of a remote CDR; for the configured
   * CDR, the agent that adds `CDR_CA_FILE` to the trust store, or the private-only agent of a
   * single-label `http:` host with a Basic login. Unset uses Node's own agent.
   */
  readonly agent?: Agent | undefined;
  /**
   * The ITS-REST release the CDR speaks when it is known without asking: `CDR_ITS_REST_VERSION`
   * of the configured CDR, or the release a remote CDR reported to the check. Unset means the
   * launcher reads it from `OPTIONS {base}/`.
   */
  readonly itsRestVersion?: ItsRestVersion | undefined;
  /** Takes a place in the budget of remote CDR connections (#171); unset for the configured CDR. */
  readonly admit?: (() => (() => void) | { readonly refused: string }) | undefined;
}

const optional = (schema: z.ZodType<string>) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

/** The `CDR_*` environment variables (an empty value counts as unset for the optional ones). */
export const cdrEnvironmentSchema = z.object({
  CDR_BASE_URL: z
    .string({ error: "is required: it names the ITS-REST root of the CDR, ending in /v1" })
    .trim()
    .min(1, "is required: it names the ITS-REST root of the CDR, ending in /v1"),
  CDR_AUTH: z.enum(["basic", "none"], { error: "must be basic or none" }),
  CDR_USERNAME: optional(z.string().trim().min(1)),
  CDR_PASSWORD_FILE: optional(z.string().trim().min(1)),
  CDR_PASSWORD: optional(z.string()),
  CDR_REQUEST_TIMEOUT_MS: optional(
    z.string().regex(/^[1-9][0-9]{0,5}$/, "must be a whole number of milliseconds"),
  ),
  CDR_CONNECT_TIMEOUT_MS: optional(
    z.string().regex(/^[1-9][0-9]{0,5}$/, "must be a whole number of milliseconds"),
  ),
  CDR_PUBLIC_BASE_URL: optional(z.string().trim().min(1)),
  CDR_MAX_RESPONSE_BYTES: optional(
    z.string().regex(/^[1-9][0-9]{0,9}$/, "must be a whole number of octets"),
  ),
  CDR_MAX_REQUEST_BYTES: optional(
    z.string().regex(/^[1-9][0-9]{0,9}$/, "must be a whole number of octets"),
  ),
  CDR_ADL2_TEMPLATES: optional(z.enum(["true", "false"], { error: "must be true or false" })),
  CDR_STORED_QUERIES: optional(z.enum(["true", "false"], { error: "must be true or false" })),
  CDR_CA_FILE: optional(z.string().trim().min(1)),
  CDR_ITS_REST_VERSION: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .enum(SUPPORTED_ITS_REST_VERSIONS, {
        error: `must be one of the ITS-REST releases the launcher supports: ${SUPPORTED_ITS_REST_VERSIONS.join(", ")}`,
      })
      .optional(),
  ),
});

function refuse(problems: readonly string[], cause?: unknown): never {
  throw new ConfigError("invalid-cdr", `CDR configuration refused: ${problems.join("; ")}`, {
    problems,
    ...(cause === undefined ? {} : { cause }),
  });
}

function parseBaseUrl(value: string, name = "CDR_BASE_URL"): Result<string, string> {
  if (!URL.canParse(value)) {
    return err(`${name} is not an absolute URL`);
  }
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return err(`${name} uses ${url.protocol.slice(0, -1)}; it must use https or http`);
  }
  if (url.username !== "" || url.password !== "") {
    return err(`${name} must not carry a user name or password: use CDR_USERNAME and CDR_PASSWORD`);
  }
  if (url.search !== "" || url.hash !== "") {
    return err(`${name} must not carry a query or a fragment`);
  }
  const href = url.href.replace(/\/$/, "");
  // NOTE: ITS-REST 1.1.0 `system.openapi.yaml`, servers: the API root is `{baseUrl}/v1`.
  if (!href.endsWith("/v1")) {
    return err(`${name} must be the ITS-REST root, ending in /v1`);
  }
  return ok(href);
}

/**
 * Reads `CDR_ADL2_TEMPLATES` and `CDR_STORED_QUERIES`: each `true` unless set to `false`.
 *
 * {@link loadCdrConfig} refuses any other value at startup, so the server never runs with one.
 */
export function cdrEndpointFlags(env: Readonly<Record<string, string | undefined>>): {
  readonly adl2Templates: boolean;
  readonly storedQueries: boolean;
} {
  return {
    adl2Templates: env["CDR_ADL2_TEMPLATES"] !== "false",
    storedQueries: env["CDR_STORED_QUERIES"] !== "false",
  };
}

/** Checks which credential variables `CDR_AUTH` needs, and returns each problem. */
function credentialProblems(
  auth: "basic" | "none",
  username: string | undefined,
  password: SecretSource,
): string[] {
  if (auth === "none") {
    return username === undefined && password.kind === "unset"
      ? []
      : ["CDR_AUTH is none, so CDR_USERNAME, CDR_PASSWORD and CDR_PASSWORD_FILE must be unset"];
  }
  const problems: string[] = [];
  if (username === undefined) {
    problems.push("CDR_AUTH is basic, so CDR_USERNAME is required");
  } else if (username.includes(":")) {
    // NOTE: RFC 7617 §2: the user-id of a Basic credential "cannot contain a colon".
    problems.push("CDR_USERNAME must not contain a colon (RFC 7617 section 2)");
  }
  if (password.kind === "unset") {
    problems.push("CDR_AUTH is basic, so CDR_PASSWORD or CDR_PASSWORD_FILE is required");
  }
  return problems;
}

/** Checks the transport rules of the base URL: no Basic over plaintext, no CA file over http. */
function transportProblems(
  url: URL,
  vars: { readonly CDR_AUTH: "basic" | "none"; readonly CDR_CA_FILE?: string | undefined },
): string[] {
  const problems: string[] = [];
  const reach = vars.CDR_AUTH === "basic" ? plaintextBasicReach(url, "CDR_BASE_URL") : ok("free");
  if (!reach.ok) problems.push(reach.error);
  if (vars.CDR_CA_FILE !== undefined && url.protocol !== "https:") {
    problems.push(
      "CDR_CA_FILE is set, but CDR_BASE_URL uses http, so no certificate is checked: use https or unset CDR_CA_FILE",
    );
  }
  return problems;
}

/** Reads `CDR_CA_FILE` and returns the agent that trusts it, or refuses the file. */
async function loadCaAgent(path: string, readTextFile: ReadTextFile): Promise<Agent> {
  let text: string;
  try {
    text = await readTextFile(path);
  } catch (cause) {
    refuse([`CDR_CA_FILE names ${path}, which cannot be read`], cause);
  }
  const bundle = parseCaBundle(text, "CDR_CA_FILE", path);
  if (!bundle.ok) refuse([bundle.error]);
  return cdrTrustAgent(bundle.value);
}

/**
 * Loads the configured CDR from the environment, with the password from `CDR_PASSWORD` or from
 * the file `CDR_PASSWORD_FILE` names, the trust anchors `CDR_CA_FILE` adds and the ITS-REST release
 * `CDR_ITS_REST_VERSION` names.
 *
 * Every problem the variables show is collected into one error. A password file's trailing
 * line break is dropped. No message names the password. No specification governs the
 * variables: our own design.
 *
 * @throws {@link ConfigError} `invalid-cdr` when a variable is missing or refused, both
 *   password variables are set, the password file cannot be read or is empty, or the CA file
 *   cannot be read or holds anything but PEM certificates.
 */
export async function loadCdrConfig(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
  resolve?: Resolver,
): Promise<CdrConfig> {
  const parsed = cdrEnvironmentSchema.safeParse(env);
  const password = secretSource(env, "CDR_PASSWORD");
  const problems: string[] = password.ok ? [] : [password.error];
  if (!parsed.success) {
    refuse([
      ...parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`),
      ...problems,
    ]);
  }
  const vars = parsed.data;
  const baseUrl = parseBaseUrl(vars.CDR_BASE_URL);
  if (!baseUrl.ok) problems.unshift(baseUrl.error);
  const publicBaseUrl =
    vars.CDR_PUBLIC_BASE_URL === undefined
      ? ok(null)
      : parseBaseUrl(vars.CDR_PUBLIC_BASE_URL, "CDR_PUBLIC_BASE_URL");
  if (!publicBaseUrl.ok) problems.push(publicBaseUrl.error);
  if (baseUrl.ok) problems.push(...transportProblems(new URL(baseUrl.value), vars));
  const source: SecretSource = password.ok ? password.value : { kind: "unset" };
  if (password.ok) problems.push(...credentialProblems(vars.CDR_AUTH, vars.CDR_USERNAME, source));
  if (!baseUrl.ok || !publicBaseUrl.ok || problems.length > 0) refuse(problems);
  const reach =
    vars.CDR_AUTH === "basic" ? plaintextBasicReach(new URL(baseUrl.value), "CDR_BASE_URL") : null;
  const agent =
    vars.CDR_CA_FILE !== undefined
      ? await loadCaAgent(vars.CDR_CA_FILE, readTextFile)
      : reach?.ok === true && reach.value === "private-only"
        ? privateOnlyAgent(resolve)
        : undefined;

  const settings = {
    baseUrl: baseUrl.value,
    requestTimeoutMs: Number(vars.CDR_REQUEST_TIMEOUT_MS ?? "30000"),
    connectTimeoutMs: Number(vars.CDR_CONNECT_TIMEOUT_MS ?? "2000"),
    publicBaseUrl: publicBaseUrl.value,
    maxResponseBytes: Number(vars.CDR_MAX_RESPONSE_BYTES ?? "16777216"),
    maxRequestBytes: Number(vars.CDR_MAX_REQUEST_BYTES ?? "4194304"),
    adl2Templates: (vars.CDR_ADL2_TEMPLATES ?? "true") === "true",
    storedQueries: (vars.CDR_STORED_QUERIES ?? "true") === "true",
    ...(agent === undefined ? {} : { agent }),
    ...(vars.CDR_ITS_REST_VERSION === undefined
      ? {}
      : { itsRestVersion: vars.CDR_ITS_REST_VERSION }),
  };
  if (source.kind === "unset" || vars.CDR_USERNAME === undefined) {
    return { ...settings, credential: null };
  }
  const where =
    source.kind === "file" ? `${source.variable} names ${source.path}, which` : source.variable;
  let secret: string;
  try {
    secret = await readSecret(source, readTextFile);
  } catch (cause) {
    refuse([`${where} cannot be read`], cause);
  }
  if (secret === "") {
    refuse([`${where} is empty`]);
  }
  const token = Buffer.from(`${vars.CDR_USERNAME}:${secret}`, "utf8").toString("base64");
  return {
    ...settings,
    credential: new CdrCredential(
      `Basic ${token}`,
      source.kind === "file" ? "CDR_PASSWORD_FILE" : "CDR_PASSWORD",
    ),
  };
}
