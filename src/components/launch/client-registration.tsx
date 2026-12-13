// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { withForm } from "@/components/form/app-form";
import { ASSERTION_AUDIENCE_CHOICES, CLIENT_TYPE_CHOICES } from "./choices";
import { launchFormOptions } from "./launch-form-options";
import { STEP_GRID } from "./step-section";

/**
 * The registered client's fields: its type (fixed to a signed JWT for a backend service), client
 * id, allowed scopes, redirect URIs and the credential its type needs.
 */
export const ClientRegistration = withForm({
  ...launchFormOptions,
  render: function ClientRegistrationRender({ form }) {
    const backend = useStore(form.store, (state) => state.values.launchType === "backend-service");
    const type = useStore(form.store, (state) => state.values.clientType);
    const credential = backend ? "confidential-asymmetric" : type;
    return (
      <div className={STEP_GRID}>
        {backend ? (
          <p className="text-sm md:col-span-2">
            A backend service is always a registered client with a signed JWT.
          </p>
        ) : (
          <div className="md:col-span-2">
            <form.AppField name="clientType">
              {(field) => (
                <field.RadioGroupField label="Client type" choices={CLIENT_TYPE_CHOICES} />
              )}
            </form.AppField>
          </div>
        )}
        <form.AppField name="clientId">
          {(field) => <field.TextField label="Client id" autoComplete="off" spellCheck={false} />}
        </form.AppField>
        <form.AppField name="scope">
          {(field) => (
            <field.TextareaField
              label="Allowed scopes"
              description={
                backend
                  ? "Space-separated system/ scopes, such as system/composition-*.rs."
                  : "Space-separated, such as launch openid patient/composition-*.rs."
              }
              rows={2}
              spellCheck={false}
            />
          )}
        </form.AppField>
        {backend ? null : (
          <form.AppField name="redirectUris">
            {(field) => (
              <field.TextareaField
                label="Redirect URIs"
                description="One per line; the redirect_uri must match one exactly."
                rows={2}
                spellCheck={false}
              />
            )}
          </form.AppField>
        )}
        {credential === "confidential-symmetric" ? (
          <form.AppField name="secret">
            {(field) => (
              <field.TextField
                label="Client secret"
                description="Kept out of the page URL; enter it again after a reload."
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
                  description="The https URL of your public keys. Fill in this or the JWKS, not both."
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </form.AppField>
            <div className="md:col-span-2">
              <form.AppField name="jwks">
                {(field) => (
                  <field.TextareaField
                    label="JWKS"
                    description='Your public keys as JSON, such as {"keys":[…]}. Never a private key.'
                    rows={4}
                    spellCheck={false}
                  />
                )}
              </form.AppField>
            </div>
            <div className="md:col-span-2">
              <form.AppField name="assertionAudience">
                {(field) => (
                  <field.RadioGroupField
                    label="Client assertion audience"
                    description="The aud your signed JWT must carry, as one value."
                    choices={ASSERTION_AUDIENCE_CHOICES}
                  />
                )}
              </form.AppField>
            </div>
          </>
        ) : null}
      </div>
    );
  },
});
