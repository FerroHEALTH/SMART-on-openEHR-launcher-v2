// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { IssuerPath } from "../discovery/handler";
import { plainIssuer, userinfoEndpoint } from "../discovery/issuer";
import { toUserInfoResponse } from "./response";
import { type UserInfoContext, userinfo } from "./userinfo";

/**
 * Answers a UserInfo request as HTTP.
 *
 * Every challenge names the plain issuer's endpoint as its `realm`, one protection space for every
 * issuer; no specification governs the realm value: our own design.
 */
export async function serveUserInfo(
  request: Request,
  path: IssuerPath,
  context: UserInfoContext,
): Promise<Response> {
  const realm = userinfoEndpoint(plainIssuer(context.origin));
  return toUserInfoResponse(await userinfo(request, path, context), realm);
}
