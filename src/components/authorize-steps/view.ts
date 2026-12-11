// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { ScopeDescription } from "@/lib/scopes/describe";

/** One simulated step of the authorize flow, in the order the pages appear. */
export type StepName = "sign-in" | "consent" | "ehr-picker" | "episode-picker";

/** One entry a step page offers in a list. */
export interface ChoiceView {
  readonly value: string;
  readonly label: string;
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

/** The simulated consent page. */
export interface ConsentView extends StepBase {
  readonly step: "consent";
  readonly user: string;
  readonly userType: "practitioner" | "patient";
  readonly granted: readonly ScopeDescription[];
  readonly withheld: readonly { readonly scope: string; readonly reason: string }[];
  readonly narrowed: readonly {
    readonly requested: string;
    readonly grantedAs: readonly string[];
  }[];
}

/** The simulated EHR picker. */
export interface EhrPickerView extends StepBase {
  readonly step: "ehr-picker";
  readonly choices: readonly ChoiceView[];
  readonly problem?: FieldProblem;
}

/** The simulated episode picker. */
export interface EpisodePickerView extends StepBase {
  readonly step: "episode-picker";
  /** The EHR the episode belongs to, when one is in context. */
  readonly ehrId?: string;
  readonly choices: readonly ChoiceView[];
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
