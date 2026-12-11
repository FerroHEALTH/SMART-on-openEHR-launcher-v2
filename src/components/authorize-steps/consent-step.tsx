// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  CircleMinusIcon,
  CircleSlashIcon,
  EyeIcon,
  type LucideIcon,
  PencilIcon,
  ShieldCheckIcon,
  TimerIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ConsentGroup } from "@/lib/scopes/describe";
import { StepForm } from "./step-controls";
import type { ChoiceView, ConsentView, GrantedScopeView } from "./view";

const GROUPS: readonly { group: ConsentGroup; title: string; icon: LucideIcon }[] = [
  { group: "read", title: "Read", icon: EyeIcon },
  { group: "write", title: "Read and write", icon: PencilIcon },
  { group: "context", title: "Sign-in and launch context", icon: ShieldCheckIcon },
];

function Who({ term, who }: Readonly<{ term: string; who: ChoiceView }>) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="font-medium">{term}</dt>
      <dd className="min-w-0 wrap-anywhere">
        {who.label === who.value ? null : `${who.label} `}
        <code className="font-mono text-muted-foreground">{who.value}</code>
      </dd>
    </div>
  );
}

function ScopeGroup({
  title,
  icon: Icon,
  scopes,
  id,
}: Readonly<{ title: string; icon: LucideIcon; scopes: readonly GrantedScopeView[]; id: string }>) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="font-heading text-sm font-semibold">
        {title}
      </h2>
      <ul className="flex flex-col gap-3">
        {scopes.map((scope) => (
          <li key={scope.scope} className="flex gap-2">
            <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span>
                <span className="sr-only">Granted: </span>
                {scope.summary}
              </span>
              <code className="font-mono text-xs break-all text-muted-foreground">
                {scope.scope}
              </code>
              {scope.details.map((detail) => (
                <span key={detail} className="flex gap-1 text-xs text-muted-foreground">
                  {scope.broad ? (
                    <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  ) : null}
                  {detail}
                </span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The simulated consent: who is signed in and for which EHR, the granted scopes in plain language
 * grouped by what they allow, what was left out and why, then Deny or Allow. The words carry the
 * meaning, never a colour (WCAG 2.2 SC 1.4.1).
 */
export function ConsentStep({ view }: Readonly<{ view: ConsentView }>) {
  const offline = view.granted.some((scope) => scope.scope === "offline_access");
  return (
    <div className="flex flex-col gap-5">
      <dl className="flex flex-col gap-1">
        <Who term="Signed in as" who={view.user} />
        {view.ehr === undefined ? null : <Who term="EHR" who={view.ehr} />}
      </dl>
      {GROUPS.map(({ group, title, icon }) => {
        const scopes = view.granted.filter((scope) => scope.group === group);
        return scopes.length === 0 ? null : (
          <ScopeGroup
            key={group}
            id={`granted-${group}`}
            title={title}
            icon={icon}
            scopes={scopes}
          />
        );
      })}
      {view.narrowed.length === 0 ? null : (
        <section aria-labelledby="narrowed-heading" className="flex flex-col gap-2">
          <h2 id="narrowed-heading" className="font-heading text-sm font-semibold">
            Granted in part
          </h2>
          <ul className="flex flex-col gap-2">
            {view.narrowed.map((item) => (
              <li key={item.requested} className="flex gap-2">
                <CircleMinusIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 wrap-anywhere">
                  Asked for <code className="font-mono">{item.requested}</code>; the client
                  registration allows only{" "}
                  <code className="font-mono">{item.grantedAs.join(" ")}</code>.
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {view.withheld.length === 0 ? null : (
        <section aria-labelledby="withheld-heading" className="flex flex-col gap-2">
          <h2 id="withheld-heading" className="font-heading text-sm font-semibold">
            Not granted
          </h2>
          <ul className="flex flex-col gap-2">
            {view.withheld.map((item) => (
              <li key={item.scope} className="flex gap-2">
                <CircleSlashIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="min-w-0 wrap-anywhere">
                  <span className="sr-only">Not granted: </span>
                  <code className="font-mono">{item.scope}</code>: {item.reason}.
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {offline ? (
        <Alert>
          <TimerIcon aria-hidden="true" />
          <AlertDescription>The app can keep access until you revoke it.</AlertDescription>
        </Alert>
      ) : null}
      <StepForm action={view.action} token={view.token} className="flex flex-wrap gap-3">
        <Button type="submit" name="decision" value="deny" variant="outline">
          Deny
        </Button>
        <Button type="submit" name="decision" value="approve">
          Allow
        </Button>
      </StepForm>
    </div>
  );
}
