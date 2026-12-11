// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { InfoIcon } from "lucide-react";
import { withForm } from "@/components/form/app-form";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { FieldGroup } from "@/components/ui/field";
import { CLIENT_MODE_CHOICES, CLIENT_TYPE_CHOICES, PKCE_CHOICES } from "./choices";
import { launchFormOptions } from "./launch-form-options";

/** The client part of the launch form: the mode, the type, the registration and PKCE. */
export const ClientFields = withForm({
  ...launchFormOptions,
  render: function ClientFieldsRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const mode = useStore(form.store, (state) => state.values.clientMode);
    const type = useStore(form.store, (state) => state.values.clientType);
    const backend = launchType === "backend-service";
    const registered = backend || mode === "registered";
    const credential = backend ? "confidential-asymmetric" : type;
    return (
      <FieldGroup>
        {backend ? (
          <Alert role="note">
            <InfoIcon aria-hidden="true" />
            <AlertDescription>
              A backend service is always a registered confidential asymmetric client with no
              redirect URI (SMART App Launch 2.2, Backend Services).
            </AlertDescription>
          </Alert>
        ) : (
          <form.AppField name="clientMode">
            {(field) => <field.RadioGroupField label="Client mode" choices={CLIENT_MODE_CHOICES} />}
          </form.AppField>
        )}
        {!backend && registered ? (
          <form.AppField name="clientType">
            {(field) => <field.RadioGroupField label="Client type" choices={CLIENT_TYPE_CHOICES} />}
          </form.AppField>
        ) : null}
        {registered ? (
          <>
            <form.AppField name="clientId">
              {(field) => (
                <field.TextField label="Client id" autoComplete="off" spellCheck={false} />
              )}
            </form.AppField>
            {backend ? null : (
              <form.AppField name="redirectUris">
                {(field) => (
                  <field.TextareaField
                    label="Redirect URIs"
                    description="One per line. The redirect_uri your app sends must match one character for character."
                    rows={2}
                    spellCheck={false}
                  />
                )}
              </form.AppField>
            )}
            <form.AppField name="scope">
              {(field) => (
                <field.TextareaField
                  label="Allowed scopes"
                  description={
                    backend
                      ? "Space-separated system/ scopes, such as system/composition-*.rs. The launcher grants no scope outside this list."
                      : "Space-separated scopes, such as launch openid patient/composition-*.rs. The launcher grants no scope outside this list."
                  }
                  rows={2}
                  spellCheck={false}
                />
              )}
            </form.AppField>
            {credential === "confidential-symmetric" ? (
              <form.AppField name="secret">
                {(field) => (
                  <field.TextField
                    label="Client secret"
                    description="A sandbox secret only: it travels in the link to this page."
                    autoComplete="off"
                    spellCheck={false}
                  />
                )}
              </form.AppField>
            ) : null}
            {credential === "confidential-asymmetric" ? (
              <>
                <form.AppField name="jwksUrl">
                  {(field) => (
                    <field.TextField
                      label="JWKS URL"
                      description="The https URL of your public key set. Fill in this or the JWKS below, not both."
                      type="url"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  )}
                </form.AppField>
                <form.AppField name="jwks">
                  {(field) => (
                    <field.TextareaField
                      label="JWKS"
                      description='Your public key set as JSON, such as {"keys":[…]}. Never paste a private key.'
                      rows={4}
                      spellCheck={false}
                    />
                  )}
                </form.AppField>
              </>
            ) : null}
          </>
        ) : null}
        {backend ? null : (
          <form.AppField name="pkce">
            {(field) => (
              <field.SelectField
                label="PKCE"
                description="SMART App Launch requires PKCE for every app; SMART on openEHR lets a confidential client leave it out."
                groups={PKCE_CHOICES}
              />
            )}
          </form.AppField>
        )}
      </FieldGroup>
    );
  },
});
