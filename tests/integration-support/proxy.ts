// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect } from "@playwright/test";
import { launcherCdrPassword } from "./flow";

/** One answer of the proxy, read once. */
export interface ProxyAnswer {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
}

/** Sends one call to the proxy with `token` as a Bearer token, or none when it is `null`. */
export async function proxyCall(
  base: string,
  token: string | null,
  method: string,
  path: string,
  init: { body?: unknown; headers?: Record<string, string> } = {},
): Promise<ProxyAnswer> {
  const headers: Record<string, string> = { Accept: "application/json", ...init.headers };
  if (token !== null) headers["Authorization"] = `Bearer ${token}`;
  let body: string | undefined;
  if (init.body !== undefined) {
    body = typeof init.body === "string" ? init.body : JSON.stringify(init.body);
    headers["Content-Type"] ??= "application/json";
  }
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
    redirect: "manual",
  });
  const answer = {
    status: response.status,
    headers: response.headers,
    text: await response.text(),
  };
  await expectNoCredential(answer);
  return answer;
}

/** Reads the JSON object of an answer. */
export function jsonOf(answer: ProxyAnswer): Record<string, unknown> {
  const value: unknown = JSON.parse(answer.text);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`expected a JSON object, got ${answer.text.slice(0, 200)}`);
  }
  return Object.fromEntries(Object.entries(value));
}

/** Reads the rows of an AQL result set (ITS-REST `ResultSet`). */
export function rowsOf(answer: ProxyAnswer): unknown[][] {
  const rows = jsonOf(answer)["rows"];
  if (!Array.isArray(rows)) throw new Error(`expected rows, got ${answer.text.slice(0, 200)}`);
  return rows.map((row: unknown) => (Array.isArray(row) ? row : [row]));
}

/**
 * Asserts that no form of the launcher's CDR credential is in the answer: the Basic value, the
 * password, and each JSON-escaped or URL-encoded (docs/architecture.md, section 3.10).
 */
export async function expectNoCredential(answer: ProxyAnswer): Promise<void> {
  const password = await launcherCdrPassword();
  const basic = Buffer.from(`launcher:${password}`).toString("base64");
  const forms = [
    password,
    basic,
    encodeURIComponent(password),
    JSON.stringify(password).slice(1, -1),
  ];
  const headers = JSON.stringify([...answer.headers.entries()]);
  for (const form of forms) {
    expect(headers).not.toContain(form);
    expect(answer.text).not.toContain(form);
  }
}

/** Asserts an RFC 6750 §3 refusal: the status, the `error` and the challenge's members. */
export function expectChallenge(
  answer: ProxyAnswer,
  status: 400 | 401 | 403,
  error: "invalid_request" | "invalid_token" | "insufficient_scope",
  realm: string,
  scope?: string,
): void {
  expect(answer.status).toBe(status);
  const challenge = answer.headers.get("www-authenticate") ?? "";
  expect(challenge.startsWith(`Bearer realm="${realm}"`)).toBe(true);
  expect(challenge).toContain(`error="${error}"`);
  expect(challenge).toContain("error_description=");
  expect(jsonOf(answer)["error"]).toBe(error);
  if (scope !== undefined) expect(challenge).toContain(`scope="${scope}"`);
}
