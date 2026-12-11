// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { EhrBrowse } from "@/lib/pickers/ehr-browse-params";
import type { EhrListResult, EpisodeListResult } from "@/lib/pickers/types";
import type { ConsentGroup, ScopeDescription } from "@/lib/scopes/describe";

/** The name of the field that carries the sealed step token, in a form and in a link. */
export const STEP_TOKEN_FIELD = "step_token";

/** One simulated step of the authorize flow, in the order the pages appear. */
export type StepName = "sign-in" | "consent" | "ehr-picker" | "episode-picker";

/** One entry a step page offers: the id it submits, the name it shows and a line under it. */
export interface ChoiceView {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
}

/** The authorize request a step page belongs to, shown so the developer can check it. */
export interface RequestFacts {
  readonly issuer: string;
  readonly clientId: string;
  readonly redirectUri: string;
  /** The `scope` the app sent, as sent. */
  readonly scope: string;
  readonly launchType: "ehr" | "standalone";
}

/** A value the server refused, with what was entered so the field keeps it. */
export interface FieldProblem {
  readonly message: string;
  readonly entered: string;
  /** Set when the value came from the "type an id" form, not from the list. */
  readonly typed?: true;
}

/**
 * How a page links to itself: the steps path and the query fields (the authorize parameters and
 * the step token) a `GET` of the same step carries.
 */
export interface SelfLink {
  readonly path: string;
  readonly fields: readonly (readonly [string, string])[];
}

interface StepBase {
  /** The URL the form posts to: the steps path with the authorize parameters. */
  readonly action: string;
  /** The sealed step token the form sends back. */
  readonly token: string;
  readonly done: readonly StepName[];
  /** The steps still to do, the current one first. */
  readonly remaining: readonly StepName[];
  readonly request: RequestFacts;
  readonly self: SelfLink;
  /** Why the last submission changed nothing, when it did not. */
  readonly notice?: string;
}

/** The simulated sign-in page. */
export interface SignInView extends StepBase {
  readonly step: "sign-in";
  readonly userType: "practitioner" | "patient";
  /** The users to choose from; empty means the id is typed. */
  readonly choices: readonly ChoiceView[];
  readonly problem?: FieldProblem;
}

/** A granted scope in plain language, with the group the consent page lists it under. */
export interface GrantedScopeView extends ScopeDescription {
  readonly group: ConsentGroup;
}

/** The simulated consent page. */
export interface ConsentView extends StepBase {
  readonly step: "consent";
  readonly user: ChoiceView;
  readonly userType: "practitioner" | "patient";
  /** The EHR in context, when it is known before the pickers. */
  readonly ehr?: ChoiceView;
  readonly granted: readonly GrantedScopeView[];
  readonly withheld: readonly { readonly scope: string; readonly reason: string }[];
  readonly narrowed: readonly {
    readonly requested: string;
    readonly grantedAs: readonly string[];
  }[];
}

/** The simulated EHR picker. */
export interface EhrPickerView extends StepBase {
  readonly step: "ehr-picker";
  /** The EHRs to offer: the ones the launch options name, or the picker's whole list. */
  readonly list: EhrListResult;
  /** Whether the launch options name the EHRs, so no other EHR may be typed. */
  readonly named: boolean;
  readonly browse: EhrBrowse;
  /** The browse parameters that were refused, when the last `GET` sent any. */
  readonly browseProblem?: string;
  readonly problem?: FieldProblem;
}

/** The simulated episode picker. */
export interface EpisodePickerView extends StepBase {
  readonly step: "episode-picker";
  /** The EHR the episode belongs to, when one is in context. */
  readonly ehr?: ChoiceView;
  /** The episodes of that EHR, when one is in context. */
  readonly list?: EpisodeListResult;
  readonly problem?: FieldProblem;
}

/** Everything one step page shows. */
export type StepView = SignInView | ConsentView | EhrPickerView | EpisodePickerView;

/** The name of each step as the pages show it. */
export const STEP_LABELS: Readonly<Record<StepName, string>> = {
  "sign-in": "Sign in",
  consent: "Consent",
  "ehr-picker": "Choose an EHR",
  "episode-picker": "Choose an episode",
};

/** Returns the URL of the page's own step with extra query fields, such as a browse state. */
export function selfHref(
  self: SelfLink,
  extra: readonly (readonly [string, string])[] = [],
): string {
  return `${self.path}?${new URLSearchParams([...self.fields, ...extra].map(([k, v]) => [k, v])).toString()}`;
}
