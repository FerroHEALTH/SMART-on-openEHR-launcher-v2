// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { SentTemplates } from "./access";

/** Returns the media type of a request, lower case and without parameters. */
export function mediaType(headers: Headers): string {
  return (headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

// NOTE: ITS-REST 1.1.0 `docs/overview/Resources.md`, "Simplified Formats", with the deprecated
// `.schema` names it keeps; only these bodies carry their template in `openehr-template-id`.
const SIMPLIFIED_JSON: readonly string[] = [
  "application/openehr.wt.flat+json",
  "application/openehr.wt.structured+json",
  "application/openehr.wt.flat.schema+json",
  "application/openehr.wt.structured.schema+json",
];

function headerValue(headers: Headers, name: string): string | undefined {
  const value = headers.get(name)?.trim();
  return value === undefined || value === "" ? undefined : value;
}

/**
 * Reads the template ids a composition write names, from the body the CDR stores.
 *
 * A canonical JSON body names its own in `archetype_details.template_id.value`; a simplified JSON
 * body names it in `openehr-template-id` (ITS-REST 1.1.0, `Requests_and_responses.md`,
 * "openehr-template-id"), or the deprecated `openehr-template_id`. Any other body, two headers
 * that differ, or a deprecated header alone that differs from the body is `unknown`. A
 * `templateId` or `template_id` query parameter is checked as well.
 */
export function sentTemplates(
  headers: Headers,
  query: URLSearchParams,
  body: Uint8Array | undefined,
): SentTemplates {
  const current = headerValue(headers, "openehr-template-id");
  const deprecated = headerValue(headers, "openehr-template_id");
  if (current !== undefined && deprecated !== undefined && current !== deprecated) {
    return {
      kind: "unknown",
      reason: "the openehr-template-id and openehr-template_id headers name different templates",
    };
  }
  const header = current ?? deprecated;
  const ids = new Set<string>();
  // NOTE: no specification governs this: our own design; EHRbase and FerroEHR read a template id
  // from these query parameters, so each one is checked as well.
  for (const name of ["templateId", "template_id"]) {
    for (const value of query.getAll(name)) ids.add(value.trim());
  }
  const media = mediaType(headers);
  if (media === "application/json") {
    let id: string | undefined;
    try {
      id =
        body === undefined ? undefined : templateIdOf(JSON.parse(new TextDecoder().decode(body)));
    } catch {
      id = undefined;
    }
    if (id === undefined) {
      return {
        kind: "unknown",
        reason: "the canonical JSON body has no archetype_details.template_id.value",
      };
    }
    if (current === undefined && deprecated !== undefined && deprecated !== id) {
      return {
        kind: "unknown",
        reason: "the deprecated openehr-template_id header names another template than the body",
      };
    }
    ids.add(id);
    if (header !== undefined) ids.add(header);
  } else if (SIMPLIFIED_JSON.includes(media)) {
    if (header === undefined) {
      return { kind: "unknown", reason: "a simplified format body needs openehr-template-id" };
    }
    ids.add(header);
  } else {
    return {
      kind: "unknown",
      reason: `a ${media === "" ? "body without a media type" : `${media} body`} is not parsed (send canonical JSON, or a simplified JSON format with openehr-template-id)`,
    };
  }
  ids.delete("");
  return { kind: "known", ids: [...ids] };
}

/** Returns `archetype_details.template_id.value` of a canonical JSON composition, if it has one. */
export function templateIdOf(value: unknown): string | undefined {
  let node: unknown = value;
  for (const key of ["archetype_details", "template_id", "value"]) {
    if (typeof node !== "object" || node === null || !(key in node)) return undefined;
    node = Reflect.get(node, key);
  }
  return typeof node === "string" ? node : undefined;
}
