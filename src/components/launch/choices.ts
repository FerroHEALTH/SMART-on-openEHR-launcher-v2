// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Choice, ChoiceGroup } from "@/components/form/fields";
import type { ClientType } from "@/lib/launch/client";
import type { LaunchFormValues } from "@/lib/launch/form-values";
import type { LaunchType, PkceMode, SimulatedError } from "@/lib/launch/options";

/** The launch types, as the launch form offers them. */
export const LAUNCH_TYPE_CHOICES: readonly Choice<LaunchType>[] = [
  {
    value: "ehr",
    label: "EHR launch",
    description:
      "The EHR opens your app with iss and launch; the launch carries the EHR and episode in context.",
  },
  {
    value: "standalone",
    label: "Standalone launch",
    description:
      "Your app starts on its own from the issuer URL and asks for its context with launch scopes.",
  },
  {
    value: "backend-service",
    label: "Backend service",
    description:
      "A service without a user gets a token with the client credentials grant and a signed assertion.",
  },
];

/** The client modes of an interactive launch. */
export const CLIENT_MODE_CHOICES: readonly Choice<LaunchFormValues["clientMode"]>[] = [
  {
    value: "open",
    label: "Open client",
    description:
      "A sandbox tolerance: any client_id is accepted as a public client and the redirect_uri your app sends is bound to the code. It must be https, or http on a loopback host.",
  },
  {
    value: "registered",
    label: "Registered client",
    description:
      "The launcher holds your client id, exact redirect URIs, allowed scopes and credential, and checks each strictly.",
  },
];

/** The client types of SMART App Launch 2.2, "Client Authentication". */
export const CLIENT_TYPE_CHOICES: readonly Choice<ClientType>[] = [
  { value: "public", label: "Public", description: "No credential; PKCE protects the code." },
  {
    value: "confidential-symmetric",
    label: "Confidential, symmetric",
    description: "Authenticates at the token endpoint with a client secret (client_secret_basic).",
  },
  {
    value: "confidential-asymmetric",
    label: "Confidential, asymmetric",
    description: "Authenticates with a signed JWT assertion (private_key_jwt, RS384 or ES384).",
  },
];

/** The PKCE rules of decision D8. */
export const PKCE_CHOICES: readonly ChoiceGroup<PkceMode>[] = [
  {
    choices: [
      { value: "s256-required", label: "Required for every client (S256)" },
      { value: "optional-for-confidential", label: "Optional for a confidential client" },
    ],
  },
];

/** Who signs in to an interactive launch. */
export const USER_TYPE_CHOICES: readonly Choice<LaunchFormValues["userType"]>[] = [
  { value: "practitioner", label: "A practitioner" },
  { value: "patient", label: "The patient of the EHR" },
];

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
