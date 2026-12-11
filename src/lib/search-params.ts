// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseSearchWith, stringifySearchWith } from "@tanstack/react-router";

/**
 * Parses one search value as a JSON scalar (a string, number, boolean or `null`), and throws on an
 * object or an array.
 *
 * The router keeps a value whose parse throws as its raw text, so a JSON object typed into a
 * search param (a JWKS) reaches the page with its own spelling, repeated members included.
 */
export function parseScalarJson(text: string): unknown {
  const value: unknown = JSON.parse(text);
  if (typeof value === "object" && value !== null) {
    throw new TypeError("a search value is text, a number, a flag or null, never a JSON structure");
  }
  return value;
}

/** Reads the page's search params: scalars as JSON, anything else as text. */
export const parseSearch = parseSearchWith(parseScalarJson);

/**
 * Writes the page's search params so {@link parseSearch} reads them back unchanged: a string that
 * would parse as a scalar is quoted, and a string holding a JSON structure is written as it is.
 */
export const stringifySearch = stringifySearchWith(JSON.stringify, parseScalarJson);
