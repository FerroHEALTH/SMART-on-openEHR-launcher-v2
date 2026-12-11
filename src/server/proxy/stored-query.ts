// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import type { ProxyFailure } from "./errors";
import { type ForwardContext, preflightJson } from "./forward";

/** The definition of one stored query at one exact version, as the CDR holds it. */
export interface StoredQueryText {
  readonly version: string;
  readonly q: string;
}

// NOTE: ITS-REST 1.1.0 `schemas/query/StoredQuery.yaml`: name, type, version (SEMVER) and q are
// required; QueryType defaults to AQL.
const storedQuerySchema = z.object({
  name: z.string(),
  type: z.string(),
  version: z.string(),
  q: z.string(),
});

const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

function semver(version: string): readonly [number, number, number] | undefined {
  const match = SEMVER.exec(version);
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function badGateway(description: string): Result<never, ProxyFailure> {
  return err({ kind: "bad-gateway", description });
}

function definitionOf(
  value: unknown,
  name: string,
): Result<StoredQueryText & { readonly order: readonly number[] }, ProxyFailure> {
  const parsed = storedQuerySchema.safeParse(value);
  if (!parsed.success) {
    return badGateway(
      `the configured CDR answered stored query ${name} without name, type, version and q`,
    );
  }
  if (parsed.data.name !== name) {
    return badGateway(`the configured CDR answered the definition of another query than ${name}`);
  }
  const order = semver(parsed.data.version);
  if (order === undefined) {
    return badGateway(
      `the configured CDR answered stored query ${name} with a version that is not SEMVER major.minor.patch`,
    );
  }
  if (parsed.data.type.toUpperCase() !== "AQL") {
    return badGateway(
      `the configured CDR answered stored query ${name} with a type other than AQL`,
    );
  }
  return ok({ version: parsed.data.version, q: parsed.data.q, order });
}

/**
 * Reads the definition a stored query run would execute, with the launcher's credential (A7).
 *
 * With a version, `GET /definition/query/{name}/{version}` resolves an exact version or a
 * `{major}` or `{major}.{minor}` prefix (ITS-REST 1.1.0 `parameters/path/version.yaml`); without
 * one, the run uses the latest version (`query_execute_stored_query.yaml`), so the list of
 * `GET /definition/query/{name}` is read and its highest SEMVER entry of exactly that name taken.
 */
export async function readStoredQuery(
  context: ForwardContext,
  name: string,
  version: string | undefined,
): Promise<Result<StoredQueryText, ProxyFailure>> {
  const segments = ["definition", "query", name, ...(version === undefined ? [] : [version])];
  const read = await preflightJson(context, segments);
  if (!read.ok) {
    return read.error.kind === "not-found"
      ? err({
          kind: "not-found",
          description: `the configured CDR holds no stored query ${name}${version === undefined ? "" : ` at version ${version}`}`,
        })
      : read;
  }
  if (version !== undefined) {
    const definition = definitionOf(read.value, name);
    if (!definition.ok) return definition;
    const { value } = definition;
    if (value.version !== version && !value.version.startsWith(`${version}.`)) {
      return badGateway(
        `the configured CDR answered version ${value.version} of stored query ${name}, which does not match ${version}`,
      );
    }
    return ok({ version: value.version, q: value.q });
  }
  if (!Array.isArray(read.value)) {
    return badGateway(`the configured CDR answered the list of stored query ${name} with no array`);
  }
  let latest: (StoredQueryText & { readonly order: readonly number[] }) | undefined;
  for (const entry of read.value) {
    if (Reflect.get(Object(entry), "name") !== name) continue;
    const definition = definitionOf(entry, name);
    if (!definition.ok) return definition;
    if (latest === undefined || compare(definition.value.order, latest.order) > 0) {
      latest = definition.value;
    }
  }
  if (latest === undefined) {
    return err({
      kind: "not-found",
      description: `the configured CDR holds no stored query ${name}`,
    });
  }
  return ok({ version: latest.version, q: latest.q });
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (let at = 0; at < a.length; at++) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}
