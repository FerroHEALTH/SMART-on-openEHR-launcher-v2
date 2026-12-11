// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { IssuerPath } from "../discovery/handler";
import { plainIssuer } from "../discovery/issuer";
import { ENDPOINT_PATHS } from "../discovery/smart-configuration";
import { type IntrospectContext, introspect } from "./introspect";
import { toIntrospectionResponse } from "./response";

/**
 * Answers an introspection request as HTTP.
 *
 * Every challenge names the plain issuer's endpoint as its `realm`, one protection space for every
 * issuer; no specification governs the realm value: our own design.
 */
export async function serveIntrospection(
  request: Request,
  path: IssuerPath,
  context: IntrospectContext,
): Promise<Response> {
  const realm = `${plainIssuer(context.origin)}${ENDPOINT_PATHS.introspection_endpoint}`;
  return toIntrospectionResponse(await introspect(request, path, context), realm);
}
