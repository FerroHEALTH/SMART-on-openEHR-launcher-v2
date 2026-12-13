// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { AssertionAudience } from "./client";
import { isSafeAppUrl, splitList, toLaunchRequest } from "./form-request";
import type { LaunchFormField, LaunchFormValues } from "./form-values";

/**
 * What the launcher's encoder returned for the form values: the URLs of the launch, its refusal,
 * or nothing yet (the values have a problem, or the encoder has not answered).
 */
export type EncodedLaunch =
  | (EncodedUrls & { readonly kind: "ehr"; readonly launch: string })
  | (EncodedUrls & { readonly kind: "standalone" | "backend-service" })
  | { readonly kind: "refused"; readonly message: string };

/** The URLs the discovery document of the launch's `iss` names. */
interface EncodedUrls {
  readonly iss: string;
  readonly discoveryUrl: string;
  readonly tokenUrl: string;
  /** The `org.openehr.rest` base: the launcher's proxy under `iss`. */
  readonly openehrBaseUrl: string;
}

/** The rows of the block, one per value an app is configured with. */
export type AppConfigurationKey =
  | "launchUrl"
  | "iss"
  | "launch"
  | "discoveryUrl"
  | "tokenUrl"
  | "openehrBaseUrl"
  | "clientId"
  | "redirectUri"
  | "scope"
  | "aud"
  | "pkce"
  | "clientAuthentication"
  | "assertionAudience";

/** What one row shows: a value, several values, a rule of the launcher, or what is missing. */
export type AppConfigurationContent =
  | { readonly kind: "value"; readonly value: string }
  | { readonly kind: "values"; readonly values: readonly string[] }
  | { readonly kind: "rule"; readonly text: string }
  | { readonly kind: "missing"; readonly reason: string };

/** One value an app is configured with, as the launch step lists it. */
export interface AppConfigurationRow {
  readonly key: AppConfigurationKey;
  /** The visible label: the protocol parameter's name where it has one. */
  readonly label: string;
  readonly content: AppConfigurationContent;
  /** Whether the value is something to paste into the app, so the row offers a copy button. */
  readonly copyable: boolean;
  /** Whether the encoder computes the value, so it is out of date while the form settles. */
  readonly encoded: boolean;
  /** One sentence on how the app uses the value, when the label does not say it. */
  readonly note?: string;
}

const STEP_1 = "in step 1, Your app";

function value(text: string): AppConfigurationContent {
  return { kind: "value", value: text };
}

function rule(text: string): AppConfigurationContent {
  return { kind: "rule", text };
}

function missing(reason: string): AppConfigurationContent {
  return { kind: "missing", reason };
}

/** Returns why a value the encoder computes is not there yet. */
function notEncoded(
  valid: boolean,
  encoded: EncodedLaunch | undefined,
  what: string,
): AppConfigurationContent {
  if (!valid) return missing(`Fix the problems the status line lists to get ${what}.`);
  if (encoded?.kind === "refused") {
    const reason = encoded.message.replace(/\.$/, "");
    return missing(
      `The launcher could not encode these options: ${reason.charAt(0).toLowerCase()}${reason.slice(1)}.`,
    );
  }
  return missing(`The launcher is computing ${what}.`);
}

/**
 * Returns the values an app needs for the chosen launch type and client, in the order the app
 * uses them, each with the value, the rule it follows, or what is missing.
 *
 * `encoded` is the encoder's answer for `values`; an answer for another launch type, as while the
 * form waits to settle, counts as none.
 */
export function appConfigurationRows(
  values: LaunchFormValues,
  encoded: EncodedLaunch | undefined,
): AppConfigurationRow[] {
  const request = toLaunchRequest(values);
  const problems = new Set<LaunchFormField | "form">(
    request.ok ? [] : request.error.map((issue) => issue.field),
  );
  const output = encoded !== undefined && encoded.kind === values.launchType ? encoded : undefined;
  const pending = (what: string) => notEncoded(request.ok, encoded, what);
  const backend = values.launchType === "backend-service";
  const registered = backend || values.clientMode === "registered";
  const clientType = backend ? "confidential-asymmetric" : values.clientType;
  const rows: AppConfigurationRow[] = [];

  switch (values.launchType) {
    case "ehr": {
      const launchUrl = values.launchUrl.trim();
      const usable = launchUrl !== "" && isSafeAppUrl(launchUrl);
      // NOTE: sal app-launch, "Register App with EHR" and "Launch App: EHR Launch": the EHR opens
      // the app's registered launch URL, so the launcher must know it.
      rows.push({
        key: "launchUrl",
        label: "Launch URL",
        content: usable
          ? value(launchUrl)
          : missing(
              launchUrl === ""
                ? `Enter your app's launch URL ${STEP_1}.`
                : `Fix your app's launch URL ${STEP_1}: use https, or http on a loopback host.`,
            ),
        copyable: usable,
        encoded: false,
        note: "Launch opens it with iss and launch added.",
      });
      // NOTE: sal app-launch, "Launch App: EHR Launch"; soe master07, "Embedded iFrame Launch":
      // the EHR passes iss and launch, and the app echoes launch in the authorization request.
      rows.push({
        key: "iss",
        label: "iss",
        content: output === undefined ? pending("the issuer") : value(output.iss),
        copyable: output !== undefined,
        encoded: true,
        note: "The launcher sends it to your launch URL; your app reads discovery from it.",
      });
      rows.push({
        key: "launch",
        label: "launch",
        content: output?.kind === "ehr" ? value(output.launch) : pending("the launch value"),
        copyable: output?.kind === "ehr",
        encoded: true,
        note: "The launcher sends it, and your app sends it back in the authorization request.",
      });
      rows.push(discoveryRow(output, pending));
      rows.push(openehrBaseRow(output, pending));
      break;
    }
    case "standalone": {
      // NOTE: sal app-launch, "Launch App: Standalone Launch" and "Retrieve
      // .well-known/smart-configuration": the app knows the server and discovers its endpoints.
      rows.push({
        key: "iss",
        label: "iss",
        content: output === undefined ? pending("the issuer") : value(output.iss),
        copyable: output !== undefined,
        encoded: true,
        note: "Enter it in your app as the server to connect to.",
      });
      rows.push(discoveryRow(output, pending));
      rows.push(openehrBaseRow(output, pending));
      break;
    }
    case "backend-service": {
      // NOTE: sal backend-services, "Retrieve .well-known/smart-configuration": the service
      // knows the server and reads its token endpoint from discovery.
      rows.push({
        key: "iss",
        label: "iss",
        content: output === undefined ? pending("the issuer") : value(output.iss),
        copyable: output !== undefined,
        encoded: true,
        note: "Enter it in your service as the server to connect to.",
      });
      rows.push(discoveryRow(output, pending));
      rows.push({
        key: "tokenUrl",
        label: "Token URL",
        content: output === undefined ? pending("the token URL") : value(output.tokenUrl),
        copyable: output !== undefined,
        encoded: true,
      });
      rows.push(openehrBaseRow(output, pending));
      break;
    }
    default: {
      const unreachable: never = values.launchType;
      return unreachable;
    }
  }

  // NOTE: sal app-launch, "Obtain authorization code": client_id is required; open mode stands
  // in for the out-of-band registration of "Register App with EHR" (our own design, D11).
  const clientId = values.clientId.trim();
  rows.push({
    key: "clientId",
    label: "client_id",
    content: !registered
      ? rule("Any value: the launcher takes it as a public client.")
      : problems.has("clientId")
        ? missing(
            clientId === ""
              ? `Enter the client id ${STEP_1}.`
              : `Fix the client id ${STEP_1}: the status line names the problem.`,
          )
        : value(clientId),
    copyable: registered && !problems.has("clientId"),
    encoded: false,
  });

  if (!backend) {
    // NOTE: sal app-launch, "Register App with EHR" and "Obtain authorization code": the
    // redirect_uri must match a registered one; an open client's is bound to the code (D11).
    const uris = splitList(values.redirectUris);
    rows.push({
      key: "redirectUri",
      label: "redirect_uri",
      content: !registered
        ? rule(
            "Your app's own: https, or http on localhost, 127.0.0.1 or [::1]; send the same value to the token endpoint.",
          )
        : problems.has("redirectUris")
          ? missing(
              uris.length === 0
                ? `Enter at least one redirect URI ${STEP_1}.`
                : `Fix the redirect URIs ${STEP_1}: the status line names the problem.`,
            )
          : uris.length === 1 && uris[0] !== undefined
            ? value(uris[0])
            : { kind: "values", values: uris },
      copyable: registered && !problems.has("redirectUris"),
      encoded: false,
      ...(registered && uris.length > 1 ? { note: "Send one of these, exactly." } : {}),
    });
  }

  rows.push(scopeRow(values, registered, problems.has("scope")));

  if (!backend) {
    // NOTE: sal app-launch, "Obtain authorization code": aud is required; the launcher accepts
    // the org.openehr.rest base or the issuer (D9, our own design where soe master04 is silent).
    rows.push({
      key: "aud",
      label: "aud",
      content: output === undefined ? pending("the aud value") : value(output.openehrBaseUrl),
      copyable: output !== undefined,
      encoded: true,
      note: "In the authorization request: the openEHR API base; the issuer is accepted as well.",
    });
    // NOTE: sal app-launch, "Considerations for PKCE Support"; sal conformance: S256 only. A
    // confidential client may go without it under soe master06 (D8).
    rows.push({
      key: "pkce",
      label: "PKCE",
      content: rule(
        values.pkce === "s256-required"
          ? "Required: send code_challenge with code_challenge_method S256, then code_verifier to the token endpoint."
          : "Optional for this confidential client; when sent, code_challenge_method is S256.",
      ),
      copyable: false,
      encoded: false,
    });
  }

  // NOTE: sal app-launch, "Support for public and confidential apps"; sal
  // client-confidential-symmetric and client-confidential-asymmetric name the methods.
  rows.push({
    key: "clientAuthentication",
    label: "Client authentication",
    content: rule(authenticationRule(registered ? clientType : "public")),
    copyable: false,
    encoded: false,
  });

  if (registered && clientType === "confidential-asymmetric") {
    // NOTE: sal client-confidential-asymmetric, "Authenticating to the Token endpoint": aud is the
    // token URL; rfc10070 §4 wants the issuer. The launch picks the rule (T10).
    rows.push({
      key: "assertionAudience",
      label: "Client assertion aud",
      content:
        output === undefined
          ? pending("the assertion audience")
          : value(values.assertionAudience === "rfc10070" ? output.iss : output.tokenUrl),
      copyable: output !== undefined,
      encoded: true,
      note: ASSERTION_AUDIENCE_NOTES[values.assertionAudience],
    });
  }
  return rows;
}

type Output = Exclude<EncodedLaunch, { kind: "refused" }> | undefined;
type Pending = (what: string) => AppConfigurationContent;

function discoveryRow(output: Output, pending: Pending): AppConfigurationRow {
  // NOTE: sal app-launch, "Retrieve .well-known/smart-configuration": the app reads the
  // authorization server's endpoints from the discovery document under iss.
  return {
    key: "discoveryUrl",
    label: "Discovery URL",
    content: output === undefined ? pending("the discovery URL") : value(output.discoveryUrl),
    copyable: output !== undefined,
    encoded: true,
  };
}

function openehrBaseRow(output: Output, pending: Pending): AppConfigurationRow {
  // NOTE: soe Service Discovery, "Services": discovery names the openEHR API as
  // services["org.openehr.rest"].baseUrl, here the launcher's proxy under iss.
  return {
    key: "openehrBaseUrl",
    label: "openEHR API base URL",
    content:
      output === undefined ? pending("the openEHR API base URL") : value(output.openehrBaseUrl),
    copyable: output !== undefined,
    encoded: true,
    note: "Your app sends its openEHR calls here with the access token; discovery names it in services.",
  };
}

const ASSERTION_AUDIENCE_NOTES: Readonly<Record<AssertionAudience, string>> = {
  either: "The token URL; the issuer is accepted as well.",
  rfc10070: "The issuer only, as RFC 10070 requires; the token URL is refused.",
  "smart-2.2": "The token URL only, as SMART App Launch 2.2 requires.",
};

function authenticationRule(clientType: LaunchFormValues["clientType"]): string {
  switch (clientType) {
    case "public":
      return "None: a public client sends its client_id and no credential.";
    case "confidential-symmetric":
      return "client_secret_basic: HTTP Basic with the client_id and the secret entered in step 1.";
    case "confidential-asymmetric":
      return "private_key_jwt: a client assertion signed with RS384 or ES384 by a key of the registered JWKS.";
    default: {
      const unreachable: never = clientType;
      return unreachable;
    }
  }
}

/** The scope an app must include to get its launch context, per launch type. */
const CONTEXT_SCOPE: Readonly<Record<LaunchFormValues["launchType"], string>> = {
  ehr: "include launch to receive the launch context",
  standalone: "include launch/patient to choose an EHR and receive its ehrId",
  "backend-service": "a backend service requests system/ scopes",
};

function scopeRow(
  values: LaunchFormValues,
  registered: boolean,
  problem: boolean,
): AppConfigurationRow {
  // NOTE: sal app-launch, "Obtain authorization code" (scope is required); soe master07,
  // "Context Selection" and "Embedded iFrame Launch"; sal backend-services, "Scopes".
  const typed = splitList(values.scope).join(" ");
  const hint = CONTEXT_SCOPE[values.launchType];
  if (!registered) {
    // NOTE: sal scopes-and-launch-context, "Scopes for requesting FHIR Resources": the letters are
    // an in-order subset of cruds, so an app may ask for less than a listed scope (S2).
    return {
      key: "scope",
      label: "scope",
      content: rule(
        `Any scope scopes_supported lists, or a narrower one with fewer letters in the same order (patient/composition-*.rs for patient/composition-*.cruds); ${hint}.`,
      ),
      copyable: false,
      encoded: false,
    };
  }
  return {
    key: "scope",
    label: "scope",
    content: problem
      ? missing(
          typed === ""
            ? `Enter the allowed scopes ${STEP_1}.`
            : `Fix the allowed scopes ${STEP_1}: the status line names the problem.`,
        )
      : value(typed),
    copyable: !problem,
    encoded: false,
    note: `Request these or fewer; ${hint}.`,
  };
}
