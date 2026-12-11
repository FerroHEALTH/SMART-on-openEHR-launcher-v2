// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { CircleCheckIcon } from "lucide-react";
import { withForm } from "@/components/form/app-form";
import { FieldGroup } from "@/components/ui/field";
import {
  ASSERTION_AUDIENCE_CHOICES,
  CLIENT_MODE_CHOICES,
  CLIENT_TYPE_CHOICES,
  OPEN_CLIENT_RULES,
  PKCE_CHOICES,
} from "./choices";
import { FormSection } from "./form-section";
import { launchFormOptions } from "./launch-form-options";

/** The client registration tab: the client mode, the client type, PKCE and the registration. */
export const ClientTab = withForm({
  ...launchFormOptions,
  render: function ClientTabRender({ form }) {
    const launchType = useStore(form.store, (state) => state.values.launchType);
    const mode = useStore(form.store, (state) => state.values.clientMode);
    const type = useStore(form.store, (state) => state.values.clientType);
    const backend = launchType === "backend-service";
    const registered = backend || mode === "registered";
    const credential = backend ? "confidential-asymmetric" : type;
    // From xl the client's kind sits in one column and its registration in the other two (#185).
    return (
      <div className="grid gap-6 xl:grid-cols-3 xl:gap-x-12">
        <FormSection title="Client" className="max-w-2xl">
          <FieldGroup className="gap-6">
            {backend ? (
              <p className="text-sm">
                A backend service is always a registered client with a signed JWT.
              </p>
            ) : (
              <>
                <form.AppField name="clientMode">
                  {(field) => (
                    <field.ToggleGroupField label="Client mode" choices={CLIENT_MODE_CHOICES} />
                  )}
                </form.AppField>
                {registered ? (
                  <form.AppField name="clientType">
                    {(field) => (
                      <field.RadioGroupField label="Client type" choices={CLIENT_TYPE_CHOICES} />
                    )}
                  </form.AppField>
                ) : (
                  <ul
                    className="flex flex-col gap-2 text-sm"
                    aria-label="What an open client may do"
                  >
                    {OPEN_CLIENT_RULES.map((rule) => (
                      <li key={rule} className="flex items-start gap-2">
                        <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                        {rule}
                      </li>
                    ))}
                  </ul>
                )}
                <form.AppField name="pkce">
                  {(field) => (
                    <field.ToggleGroupField
                      label="PKCE"
                      description="SMART App Launch requires PKCE; SMART on openEHR lets a confidential client leave it out."
                      choices={PKCE_CHOICES}
                    />
                  )}
                </form.AppField>
              </>
            )}
          </FieldGroup>
        </FormSection>
        {registered ? (
          <FormSection title="Registration" className="xl:col-span-2">
            <div className="grid content-start gap-6 md:grid-cols-2 md:gap-x-10">
              <form.AppField name="clientId">
                {(field) => (
                  <field.TextField label="Client id" autoComplete="off" spellCheck={false} />
                )}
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
                        description="The https URL of your public keys; or paste the JWKS below."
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
          </FormSection>
        ) : null}
      </div>
    );
  },
});
