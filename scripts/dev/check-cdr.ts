// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The check `pnpm configure` runs after it writes the configuration: one bounded query to the
// CDR with the chosen login, reported in one line. It reports only; it never refuses.

import { CdrError, createCdrClient, type Fetch } from "../../src/server/cdr/client.ts";

/** How long the check waits for the CDR, in milliseconds. */
export const CDR_CHECK_TIMEOUT_MS = 5_000;

/** The CDR and the login the check uses. */
export interface CdrCheckTarget {
  readonly url: string;
  readonly username?: string;
  readonly password?: string;
}

/** The ad hoc population query the check runs (ITS-REST Query API, `query_execute_adhoc_post`). */
const PROBE = "SELECT e/ehr_id/value FROM EHR e";

/** Names a connection failure by its system error code alone, which holds no value. */
function connectionReason(error: CdrError): string {
  const cause: unknown = error.cause;
  const inner: unknown = cause instanceof Error ? cause.cause : undefined;
  const code = inner instanceof Error && "code" in inner ? inner.code : undefined;
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{1,40}$/.test(code)
    ? `the connection failed (${code})`
    : "the connection failed";
}

/**
 * Sends one query to the CDR with the login and returns the line that reports the answer.
 *
 * The line names a status, a system error code or a CDR error kind, never the URL, the user
 * name or the password.
 */
export async function checkCdr(target: CdrCheckTarget, fetchFn: Fetch): Promise<string> {
  const header =
    target.username === undefined || target.password === undefined
      ? undefined
      : `Basic ${Buffer.from(`${target.username}:${target.password}`, "utf8").toString("base64")}`;
  const client = createCdrClient(
    {
      baseUrl: target.url.replace(/\/$/, ""),
      credential:
        header === undefined ? null : { header: () => header, passwordVariable: "CDR_PASSWORD" },
      requestTimeoutMs: CDR_CHECK_TIMEOUT_MS,
    },
    fetchFn,
  );
  try {
    await client.queryAql(PROBE, 1);
    return "Checked the CDR: the CDR answered.";
  } catch (error) {
    if (!(error instanceof CdrError)) throw error;
    switch (error.kind) {
      case "refused-credential":
        return `Checked the CDR: the CDR refused the login (${error.status ?? "no status"}): run pnpm configure --force with the right user and password.`;
      case "timeout":
        return `Checked the CDR: the CDR could not be reached: no answer within ${CDR_CHECK_TIMEOUT_MS / 1000} s.`;
      case "unreachable":
        return `Checked the CDR: the CDR could not be reached: ${connectionReason(error)}.`;
      case "not-found":
      case "unexpected-status":
      case "malformed-response":
        return `Checked the CDR: the CDR answered, but not as ITS-REST defines: ${error.message}`;
      case "remote-cdr":
      case "rate-limited":
        return `Checked the CDR: ${error.message}`;
      default: {
        const unknownKind: never = error.kind;
        return `Checked the CDR: ${String(unknownKind)}`;
      }
    }
  }
}
