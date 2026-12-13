// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Agent } from "node:https";
import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import type { CdrCredential } from "../cdr/config";
import { isSafeDisplayText, UNSAFE_DISPLAY_TEXT } from "../cdr/display-text";
import {
  type ItsRestVersion,
  optionsSchema,
  SUPPORTED_ITS_REST_VERSIONS,
  supportedItsRestVersion,
} from "../cdr/its-rest-version";
import {
  type CdrReply,
  CdrTransportError,
  type CdrTransportLimits,
  sendToCdr,
} from "../cdr/transport";
import { CHECK_MAX_BYTES, REMOTE_LIMITS } from "./network";
import { hostOf, type RemoteCdrUrl } from "./url";

/** What the launch form shows of a CDR that passed the check; every value renders as text. */
export interface CompatibilityReport {
  readonly baseUrl: RemoteCdrUrl;
  readonly version: ItsRestVersion;
  readonly solution: string | null;
  readonly solutionVersion: string | null;
  readonly vendor: string | null;
  /** Known differences of the CDR from ITS-REST, shown as information only. */
  readonly notes: readonly string[];
}

/** The step of the R5 contract a CDR failed, with a message that says what to fix. */
export interface CompatibilityFailure {
  readonly step: "options" | "version" | "endpoints" | "query" | "network";
  readonly description: string;
}

const resultSetSchema = z.object({ columns: z.array(z.unknown()), rows: z.array(z.unknown()) });

/** The population query of step 5: it "MUST NOT" carry `ehr_id` (ITS-REST `docs/query/Request.md`). */
export const CHECK_QUERY = { q: "SELECT e/ehr_id/value FROM EHR e", fetch: 1 } as const;

interface Exchange {
  readonly agent: Agent;
  readonly credential: CdrCredential | null;
  readonly admit: CdrTransportLimits["admit"];
}

function fail(step: CompatibilityFailure["step"], description: string) {
  return err<CompatibilityFailure>({ step, description });
}

function networkFailure(error: unknown, host: string): CompatibilityFailure {
  if (error instanceof CdrTransportError) {
    switch (error.kind) {
      case "refused-address":
      case "busy":
        return { step: "network", description: error.message };
      case "connect-timeout":
      case "headers-timeout":
      case "request-timeout":
        return {
          step: "network",
          description: `the CDR at ${host} did not answer within ${error.limitMs / 1000} s (SSRF R12)`,
        };
      case "too-large":
        return {
          step: "network",
          description: `the CDR at ${host} answered more than ${CHECK_MAX_BYTES} octets (SSRF R13)`,
        };
      case "unreachable":
        break;
      default: {
        const unreachable: never = error.kind;
        return unreachable;
      }
    }
  }
  // NOTE: SSRF R10, R16: a TLS failure is reported without the resolved address or a body.
  return {
    step: "network",
    description: `the CDR at ${host} cannot be reached over https with a valid certificate for its name (SSRF R10)`,
  };
}

async function readBody(reply: CdrReply): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of reply.body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    total += bytes.byteLength;
    if (total > CHECK_MAX_BYTES) {
      reply.body.destroy();
      throw new CdrTransportError("too-large", "over the size cap", 0);
    }
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}

async function call(
  exchange: Exchange,
  method: "OPTIONS" | "POST",
  url: URL,
  body?: string,
): Promise<
  Result<{ status: number; location: string | undefined; json: unknown }, CompatibilityFailure>
> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (exchange.credential !== null) headers["authorization"] = exchange.credential.header();
  const bytes = body === undefined ? undefined : new TextEncoder().encode(body);
  if (bytes !== undefined) {
    headers["content-type"] = "application/json";
    headers["content-length"] = String(bytes.byteLength);
  }
  try {
    const reply = await sendToCdr(
      { method, url, headers, body: bytes },
      { ...REMOTE_LIMITS, agent: exchange.agent, admit: exchange.admit },
    );
    const location = reply.headers.location;
    const raw = await readBody(reply);
    let json: unknown;
    try {
      json = JSON.parse(raw.toString("utf8"));
    } catch {
      // NOTE: no specification governs this: our own design; a body that is not JSON fails the
      // step that reads it, named by its status, never quoted (SSRF R16).
      json = undefined;
    }
    return ok({ status: reply.status, location, json });
  } catch (error) {
    return err(networkFailure(error, url.host));
  }
}

function redirectFailure(
  step: CompatibilityFailure["step"],
  status: number,
  location: string | undefined,
  from: URL,
) {
  const target =
    location !== undefined && URL.canParse(location, from)
      ? new URL(location, from).origin
      : "an unnamed location";
  return fail(
    step,
    `the CDR answered ${status}, a redirect to ${target}, which the launcher does not follow (SSRF R11)`,
  );
}

/** The members of the `OPTIONS /` answer the launch form shows as the CDR's name. */
const DISPLAYED_MEMBERS = ["solution", "solution_version", "vendor"] as const;

/** Returns the known differences of a CDR from ITS-REST that the #8 research found. */
function notesFor(solution: string | undefined): string[] {
  if (solution === undefined || !/ehrbase/i.test(solution)) return [];
  return [
    "EHRbase ignores ehr_id on AQL; the proxy holds a patient-scoped query to the EHR in context itself.",
    "EHRbase builds Location from the request host; the proxy rewrites it to its own base.",
  ];
}

/**
 * Runs the compatibility check of R5 against a base URL that passed the URL rules: `OPTIONS
 * {base}/` answers the ITS-REST `Options` schema with a supported `restapi_specs_version` and, if
 * it lists `endpoints`, `/ehr` and `/query`; then a population AQL answers a result set.
 *
 * Every call goes through the guarded agent; no redirect is followed and every answer is capped
 * at {@link CHECK_MAX_BYTES} and validated with a schema before use.
 */
export async function runCompatibilityCheck(
  url: RemoteCdrUrl,
  credential: CdrCredential | null,
  agent: Agent,
  admit?: CdrTransportLimits["admit"],
): Promise<Result<CompatibilityReport, CompatibilityFailure>> {
  const exchange = { agent, credential, admit };
  const host = hostOf(url);
  const optionsUrl = new URL(`${url}/`);
  const options = await call(exchange, "OPTIONS", optionsUrl);
  if (!options.ok) return options;
  const { status } = options.value;
  if (status >= 300 && status < 400) {
    return redirectFailure("options", status, options.value.location, optionsUrl);
  }
  if (status === 401 || status === 403) {
    return fail("options", `the CDR refused the credential (HTTP ${status} to OPTIONS ${url}/)`);
  }
  const parsed = optionsSchema.safeParse(options.value.json);
  if (status !== 200 || !parsed.success) {
    return fail(
      "options",
      `the server at ${host} does not answer the openEHR System API (OPTIONS ${url}/ returned ${status}${status === 200 ? " without restapi_specs_version" : ""}); check that the base URL is the ITS-REST root, ending in /v1`,
    );
  }
  const unsafe = DISPLAYED_MEMBERS.find((member) => {
    const value = parsed.data[member];
    return value !== undefined && !isSafeDisplayText(value);
  });
  if (unsafe !== undefined) {
    return fail(
      "options",
      `the CDR's OPTIONS answer is a malformed response: ${unsafe} ${UNSAFE_DISPLAY_TEXT}`,
    );
  }
  const reported = parsed.data.restapi_specs_version;
  const version = supportedItsRestVersion(reported);
  if (version === undefined) {
    return fail(
      "version",
      `the CDR reports ITS-REST ${reported}; the launcher supports ${SUPPORTED_ITS_REST_VERSIONS.join(", ")}`,
    );
  }
  const { endpoints } = parsed.data;
  if (endpoints !== undefined && !(endpoints.includes("/ehr") && endpoints.includes("/query"))) {
    return fail(
      "endpoints",
      "the CDR does not list the /ehr and /query APIs in its OPTIONS answer",
    );
  }
  const queryUrl = new URL(`${url}/query/aql`);
  const query = await call(exchange, "POST", queryUrl, JSON.stringify(CHECK_QUERY));
  if (!query.ok) return query;
  const queried = query.value;
  if (queried.status >= 300 && queried.status < 400) {
    return redirectFailure("query", queried.status, queried.location, queryUrl);
  }
  if (queried.status === 401 || queried.status === 403) {
    return fail(
      "query",
      `the CDR refused the credential (HTTP ${queried.status} to POST /query/aql)`,
    );
  }
  if (queried.status !== 200 || !resultSetSchema.safeParse(queried.json).success) {
    return fail(
      "query",
      `the CDR's Query API failed (HTTP ${queried.status} to a population AQL over EHR, where a result set with columns and rows is required)`,
    );
  }
  return ok({
    baseUrl: url,
    version,
    solution: parsed.data.solution ?? null,
    solutionVersion: parsed.data.solution_version ?? null,
    vendor: parsed.data.vendor ?? null,
    notes: notesFor(parsed.data.solution),
  });
}
