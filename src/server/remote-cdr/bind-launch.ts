// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { LaunchFormIssue, LaunchRequest } from "../../lib/launch/form-request";
import { err, ok, type Result } from "../../lib/result";
import { cookieValue } from "../authorize/session";
import type { Clock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import { type BrowserRequestHeaders, fromLauncherPage } from "./client-address";
import { cdrTargetOf, credentialFor, type RemoteContext } from "./context";
import { CREDENTIAL_COOKIE } from "./credential";

/** What binding a launch to the browser that encodes it needs from the server. */
export interface BindLaunchContext {
  readonly remote: RemoteContext | undefined;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  readonly launcherOrigin: string;
}

/** The request that asks to encode a launch: its origin headers and its `Cookie` header. */
export interface BindLaunchRequest extends BrowserRequestHeaders {
  readonly cookieHeader: string | null;
}

function refused(message: string): Result<LaunchRequest, LaunchFormIssue> {
  return err({ field: "cdrUrl", message });
}

/**
 * Binds a launch of a CDR that takes a credential to the browser that encodes it: the request
 * must come from the launch form's own page, and the session id of its credential cookie is
 * sealed into the options, so authorize spends only the cookie of the same browser (B1).
 *
 * A launch of the configured CDR, or of a CDR without a credential, carries no session id.
 */
export async function bindLaunchToBrowser(
  request: LaunchRequest,
  browser: BindLaunchRequest,
  context: BindLaunchContext,
): Promise<Result<LaunchRequest, LaunchFormIssue>> {
  const { cdr } = request.options;
  if (cdr.kind !== "remote") return ok(request);
  const { sid: _ignored, ...unbound } = cdr;
  const withSid = (sid: string | undefined): LaunchRequest => ({
    ...request,
    options: { ...request.options, cdr: sid === undefined ? unbound : { ...unbound, sid } },
  });
  if (cdr.auth === "none") return ok(withSid(undefined));
  // NOTE: OWASP ASVS 5.0 3.5.1: a launch that spends this browser's credential is encoded only
  // for the launch form's own page (docs/architecture.md section 3.12, B1).
  if (!fromLauncherPage(browser, context.launcherOrigin)) {
    return refused("A launch of a CDR with a login is encoded for the launch form's own page only");
  }
  const target = await cdrTargetOf(request.options, context.remote, context.sealing, context.clock);
  if (!target.ok) return refused(`The CDR cannot be launched: ${target.error.description}`);
  if (target.value.kind !== "remote" || context.remote === undefined) {
    return refused("The CDR cannot be launched: this launcher offers no CDR of your own");
  }
  const opened = await credentialFor(
    target.value.descriptor,
    cookieValue(browser.cookieHeader, CREDENTIAL_COOKIE),
    context.remote,
    context.clock,
    { form: "cookie", sid: "any" },
  );
  if (!opened.ok || opened.value?.sid === undefined) {
    return refused(
      `The CDR login of this browser cannot be used: ${opened.ok ? "the cookie names no session" : opened.error}; check the CDR again`,
    );
  }
  return ok(withSid(opened.value.sid));
}
