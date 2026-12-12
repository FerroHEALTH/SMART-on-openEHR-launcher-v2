// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Choice, ChoiceGroup } from "@/components/form/choice-fields";
import type { AssertionAudience, ClientType } from "@/lib/launch/client";
import type { LaunchFormField, LaunchFormValues } from "@/lib/launch/form-values";
import type { LaunchType, PkceMode, SimulatedError } from "@/lib/launch/options";

/** The launch kinds of the launch type select: a launch type and who signs in, in one choice. */
export const LAUNCH_KINDS = [
  "practitioner-ehr",
  "patient-portal",
  "practitioner-standalone",
  "patient-standalone",
  "backend-service",
] as const;

/** One launch kind. */
export type LaunchKind = (typeof LAUNCH_KINDS)[number];

/** The launch kinds with their one line of help. */
export const LAUNCH_KIND_CHOICES: readonly ChoiceGroup<LaunchKind>[] = [
  {
    choices: [
      {
        value: "practitioner-ehr",
        label: "Practitioner EHR launch",
        description: "A practitioner opens your app inside the EHR.",
      },
      {
        value: "patient-portal",
        label: "Patient portal launch",
        description: "A patient opens your app inside the patient portal.",
      },
      {
        value: "practitioner-standalone",
        label: "Practitioner standalone launch",
        description: "A practitioner opens your app directly; it asks for its context.",
      },
      {
        value: "patient-standalone",
        label: "Patient standalone launch",
        description: "A patient opens your app directly; it asks for its context.",
      },
      {
        value: "backend-service",
        label: "Backend service",
        description: "Your service gets a token with no user.",
      },
    ],
  },
];

/** Returns the launch kind of a launch type and the user who signs in. */
export function launchKindOf(
  launchType: LaunchType,
  userType: LaunchFormValues["userType"],
): LaunchKind {
  switch (launchType) {
    case "ehr":
      return userType === "patient" ? "patient-portal" : "practitioner-ehr";
    case "standalone":
      return userType === "patient" ? "patient-standalone" : "practitioner-standalone";
    case "backend-service":
      return "backend-service";
    default: {
      const unreachable: never = launchType;
      return unreachable;
    }
  }
}

/** Returns the launch type and the user of a launch kind; a backend service keeps the user. */
export function launchKindParts(kind: LaunchKind): {
  launchType: LaunchType;
  userType?: LaunchFormValues["userType"];
} {
  switch (kind) {
    case "practitioner-ehr":
      return { launchType: "ehr", userType: "practitioner" };
    case "patient-portal":
      return { launchType: "ehr", userType: "patient" };
    case "practitioner-standalone":
      return { launchType: "standalone", userType: "practitioner" };
    case "patient-standalone":
      return { launchType: "standalone", userType: "patient" };
    case "backend-service":
      return { launchType: "backend-service" };
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

/** Returns the label of a launch kind. */
export function launchKindLabel(kind: LaunchKind): string {
  return (
    LAUNCH_KIND_CHOICES.flatMap((group) => group.choices).find((c) => c.value === kind)?.label ??
    kind
  );
}

/** The client modes of an interactive launch. */
export const CLIENT_MODE_CHOICES: readonly Choice<LaunchFormValues["clientMode"]>[] = [
  { value: "open", label: "Open client" },
  { value: "registered", label: "Registered client" },
];

/** What the launcher accepts from an open client, shown as a checklist. */
export const OPEN_CLIENT_RULES: readonly string[] = [
  "Any client_id is accepted as a public client.",
  "The redirect_uri your app sends is bound to the code (https, or http on a loopback host).",
  "Any scope the launcher offers can be requested.",
  "PKCE follows the rule below.",
];

/** The client types of SMART App Launch 2.2, "Client Authentication". */
export const CLIENT_TYPE_CHOICES: readonly Choice<ClientType>[] = [
  { value: "public", label: "Public", description: "No credential; PKCE protects the code." },
  {
    value: "confidential-symmetric",
    label: "Confidential with a client secret",
    description: "Authenticates at the token endpoint with client_secret_basic.",
  },
  {
    value: "confidential-asymmetric",
    label: "Confidential with a signed JWT",
    description: "Authenticates with private_key_jwt, signed with RS384 or ES384.",
  },
];

/** The client assertion audiences of decision T10, each with the source that requires it. */
export const ASSERTION_AUDIENCE_CHOICES: readonly Choice<AssertionAudience>[] = [
  {
    value: "either",
    label: "Issuer or token endpoint",
    description: "Accepts the issuer or the token endpoint URL. The launcher's own default.",
  },
  {
    value: "rfc10070",
    label: "Issuer only",
    description: "RFC 10070: aud is the issuer; the token endpoint URL is refused.",
  },
  {
    value: "smart-2.2",
    label: "Token endpoint only",
    description: "SMART App Launch 2.2: aud is the token endpoint URL.",
  },
];

/** The PKCE rules of decision D8. */
export const PKCE_CHOICES: readonly Choice<PkceMode>[] = [
  { value: "s256-required", label: "Required (S256)" },
  { value: "optional-for-confidential", label: "Optional for a confidential client" },
];

/** The place of each field on the page, from the top of step 1 to the end of step 3. */
const PAGE_ORDER: Readonly<Record<LaunchFormField | "form", number>> = {
  form: 0,
  launchType: 1,
  userType: 1,
  launchUrl: 2,
  clientMode: 3,
  clientType: 4,
  clientId: 5,
  scope: 6,
  redirectUris: 7,
  secret: 8,
  jwksUrl: 9,
  jwks: 10,
  assertionAudience: 11,
  pkce: 12,
  ehrIds: 13,
  practitionerIds: 14,
  episodeId: 15,
  episodeMode: 15,
  simulateEhrFrame: 16,
  showFrameBanner: 17,
  skipLogin: 18,
  skipConsent: 19,
  simulatedError: 20,
  accessTokenLifetime: 21,
  cdrUrl: 22,
  cdrAuth: 23,
  cdrDescriptor: 24,
};

/** Returns the fields once each, in the order the page shows them. */
export function inPageOrder<F extends LaunchFormField | "form">(fields: readonly F[]): F[] {
  return [...new Set(fields)].sort((a, b) => PAGE_ORDER[a] - PAGE_ORDER[b]);
}

/** The name of each field, as the status line lists the fields with a problem. */
export const FIELD_NAMES: Readonly<Record<LaunchFormField | "form", string>> = {
  launchType: "Launch type",
  clientMode: "Client mode",
  clientType: "Client type",
  clientId: "Client id",
  redirectUris: "Redirect URIs",
  scope: "Allowed scopes",
  secret: "Client secret",
  jwksUrl: "JWKS URL",
  jwks: "JWKS",
  assertionAudience: "Client assertion audience",
  pkce: "PKCE",
  userType: "Launch type",
  ehrIds: "EHR",
  practitionerIds: "Practitioners",
  episodeId: "Episode",
  episodeMode: "Episode",
  skipLogin: "Skip sign-in",
  skipConsent: "Skip consent",
  simulateEhrFrame: "EHR frame",
  showFrameBanner: "Patient banner",
  simulatedError: "Simulated error",
  accessTokenLifetime: "Access token lifetime",
  launchUrl: "Launch URL",
  cdrUrl: "CDR base URL",
  cdrAuth: "CDR login",
  cdrDescriptor: "CDR check",
  form: "Launch options",
};

/** The text of each simulated error, as the form and the output name it. */
export const SIMULATED_ERROR_LABELS: Readonly<Record<SimulatedError, string>> = {
  "authorize-invalid-client": "Authorize: the client is not recognised",
  "authorize-invalid-scope": "Authorize: invalid_scope",
  "authorize-invalid-redirect-uri": "Authorize: the redirect URI does not match",
  "token-invalid-client": "Token: invalid_client",
  "token-expired-refresh-token": "Token: the refresh token has expired (invalid_grant)",
  "request-invalid-token": "Proxy: the access token is invalid (invalid_token)",
  "request-expired-token": "Proxy: the access token has expired (invalid_token)",
};

/**
 * The help text of the simulated error field: what the chosen error does, or the general rule
 * when no error or a step error is chosen.
 */
export function simulatedErrorHelp(value: LaunchFormValues["simulatedError"]): string {
  switch (value) {
    case "request-invalid-token":
      return "The token endpoint issues normal tokens, then the proxy refuses every call with 401 invalid_token, as for a token it cannot accept. Its error_description says the error was simulated.";
    case "request-expired-token":
      return "The token endpoint issues normal tokens with their real expiry, then the proxy refuses every call with 401 invalid_token, as for an expired token. Its error_description says the error was simulated.";
    default:
      return "The launcher answers with this error at its step.";
  }
}

const errorChoice = (value: SimulatedError): Choice<SimulatedError> => ({
  value,
  label: SIMULATED_ERROR_LABELS[value],
});

/** The simulated errors, grouped by the step that returns them. */
export function simulatedErrorChoices(
  backend: boolean,
): readonly ChoiceGroup<LaunchFormValues["simulatedError"]>[] {
  const none: ChoiceGroup<LaunchFormValues["simulatedError"]> = {
    choices: [{ value: "", label: "None: a normal launch" }],
  };
  const token = backend
    ? [errorChoice("token-invalid-client")]
    : [errorChoice("token-invalid-client"), errorChoice("token-expired-refresh-token")];
  return [
    none,
    ...(backend
      ? []
      : [
          {
            label: "Authorize step",
            choices: [
              errorChoice("authorize-invalid-client"),
              errorChoice("authorize-invalid-scope"),
              errorChoice("authorize-invalid-redirect-uri"),
            ],
          },
        ]),
    { label: "Token step", choices: token },
    {
      label: "Proxy requests",
      choices: [errorChoice("request-invalid-token"), errorChoice("request-expired-token")],
    },
  ];
}
