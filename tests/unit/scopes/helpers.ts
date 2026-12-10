// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseScope, parseScopeToken } from "@/lib/scopes/parse";
import type { ParsedScope, ResourceScope, ScopeError, ScopeSet } from "@/lib/scopes/types";

/** Parses a `scope` value the test expects to be valid, failing the test otherwise. */
export function scopeSet(value: string): ScopeSet {
  const result = parseScope(value);
  if (!result.ok) throw new Error(`expected a valid scope: ${result.error.description}`);
  return result.value;
}

/** Parses one token the test expects to be valid, failing the test otherwise. */
export function token(value: string): ParsedScope {
  const result = parseScopeToken(value);
  if (!result.ok) throw new Error(`expected a valid token: ${result.error.description}`);
  return result.value;
}

/** Parses one token the test expects to be a resource scope. */
export function resource(value: string): ResourceScope {
  const parsed = token(value);
  if (parsed.kind !== "resource") throw new Error(`expected a resource scope, got ${parsed.kind}`);
  return parsed;
}

/** Parses a `scope` value the test expects to be refused and returns the refusal. */
export function refusal(value: string): ScopeError {
  const result = parseScope(value);
  if (result.ok) throw new Error(`expected a refusal for ${value}`);
  return result.error;
}
