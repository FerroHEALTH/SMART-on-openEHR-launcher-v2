// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import {
  type FieldProblem,
  type RequestFacts,
  STEP_TOKEN_FIELD,
  type StepView,
} from "../../../components/authorize-steps/view";
import { DEFAULT_BROWSE, type EhrBrowse } from "../../../lib/pickers/ehr-browse-params";
import { consentGroup, describeScope, describeWithheld } from "../../../lib/scopes/describe";
import type { Clock } from "../../clock";
import type { SealingKeys } from "../../keys/key-ring";
import { type PreparedRequest, STEPS_PATH } from "../authorize";
import type { FlowProgress, Resolution } from "../interaction";
import type { InteractionStep } from "../outcome";
import { labelFor, type StepChoice, type StepDirectory, userChoices } from "./directory";
import { requestDigest, sealStepState } from "./token";

/** What a step page is built from, besides the request. */
export interface ViewInput {
  readonly resolution: Extract<Resolution, { readonly kind: "steps" }>;
  readonly done: readonly InteractionStep[];
  readonly progress: FlowProgress;
  readonly csrf: string;
  readonly notice?: string;
  readonly problem?: FieldProblem;
  /** The search, filters, sort and page of the EHR picker. */
  readonly browse?: EhrBrowse;
  /** The browse parameters a `GET` sent that the picker does not offer. */
  readonly browseProblem?: string;
}

/** What building a page needs from the server. */
export interface ViewContext {
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  readonly directory: StepDirectory;
}

/** Returns the URL a step form posts to: the steps path with the authorize parameters. */
export function stepsUrl(prepared: PreparedRequest): string {
  return `${prepared.issuer}${STEPS_PATH}?${prepared.search.toString()}`;
}

function facts(prepared: PreparedRequest): RequestFacts {
  return {
    issuer: prepared.issuer,
    clientId: prepared.client.clientId,
    redirectUri: prepared.client.redirectUri,
    scope: prepared.search.get("scope") ?? "",
    launchType: prepared.client.launch === undefined ? "standalone" : "ehr",
  };
}

function choice(choices: readonly StepChoice[], value: string): StepChoice {
  return (
    choices.find((entry) => entry.value === value) ?? { value, label: labelFor(choices, value) }
  );
}

/**
 * Builds the page of the first step a request still needs, with a fresh step token bound to the
 * request and the CSRF cookie.
 *
 * @throws Error when the resolution names no step; the caller issues the code then.
 */
export async function buildStepView(
  prepared: PreparedRequest,
  input: ViewInput,
  context: ViewContext,
): Promise<StepView> {
  const { resolution } = input;
  const step = resolution.steps[0];
  if (step === undefined) throw new Error("a step page needs a step to show");
  const token = await sealStepState(
    context.sealing,
    {
      req: await requestDigest(prepared.search),
      csrf: input.csrf,
      step,
      done: input.done,
      progress: input.progress,
    },
    context.clock,
  );
  const base = {
    action: stepsUrl(prepared),
    token,
    self: {
      path: `${prepared.issuer}${STEPS_PATH}`,
      fields: [...prepared.search, [STEP_TOKEN_FIELD, token] as const],
    },
    done: input.done,
    remaining: resolution.steps,
    request: facts(prepared),
    ...(input.notice === undefined ? {} : { notice: input.notice }),
  };
  const problem = input.problem === undefined ? {} : { problem: input.problem };
  const { options } = prepared.client;
  switch (step) {
    case "sign-in":
      return {
        ...base,
        ...problem,
        step,
        userType: options.userType,
        choices: await userChoices(options, context.directory),
      };
    case "consent": {
      const { grant } = prepared.checked;
      const people =
        options.userType === "patient"
          ? await context.directory.patients()
          : await context.directory.practitioners();
      const { ehrId } = resolution.context;
      const user = choice(people, resolution.user?.account ?? "");
      return {
        ...base,
        step,
        user,
        userType: options.userType,
        ...(ehrId === undefined ? {} : { ehr: choice(await context.directory.patients(), ehrId) }),
        granted: grant.granted.map((scope) => ({
          ...describeScope(scope, options.userType),
          group: consentGroup(scope),
        })),
        withheld: grant.withheld.map((item) => ({
          scope: item.scope,
          reason: describeWithheld(item.reason),
        })),
        narrowed: grant.narrowed.map((item) => ({
          requested: item.requested,
          grantedAs: item.grantedAs,
        })),
      };
    }
    case "ehr-picker":
      return {
        ...base,
        ...problem,
        step,
        list: await context.directory.ehrs(options.ehrIds),
        named: options.ehrIds.length > 0,
        browse: input.browse ?? DEFAULT_BROWSE,
        ...(input.browseProblem === undefined ? {} : { browseProblem: input.browseProblem }),
      };
    case "episode-picker": {
      const { ehrId } = resolution.context;
      if (ehrId === undefined) return { ...base, ...problem, step };
      return {
        ...base,
        ...problem,
        step,
        ehr: choice(await context.directory.patients(), ehrId),
        list: await context.directory.episodes(ehrId),
      };
    }
    default: {
      const unreachable: never = step;
      return unreachable;
    }
  }
}
