// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type {
  FieldProblem,
  RequestFacts,
  StepView,
} from "../../../components/authorize-steps/view";
import { describeScope, describeWithheld } from "../../../lib/scopes/describe";
import type { Clock } from "../../clock";
import type { SealingKeys } from "../../keys/key-ring";
import { type PreparedRequest, STEPS_PATH } from "../authorize";
import type { FlowProgress, Resolution } from "../interaction";
import type { InteractionStep } from "../outcome";
import { ehrChoices, type StepDirectory, userChoices } from "./directory";
import { requestDigest, sealStepState } from "./token";

/** What a step page is built from, besides the request. */
export interface ViewInput {
  readonly resolution: Extract<Resolution, { readonly kind: "steps" }>;
  readonly done: readonly InteractionStep[];
  readonly progress: FlowProgress;
  readonly csrf: string;
  readonly notice?: string;
  readonly problem?: FieldProblem;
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
      return {
        ...base,
        step,
        user: resolution.user?.account ?? "",
        userType: options.userType,
        granted: grant.granted.map((scope) => describeScope(scope, options.userType)),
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
        choices: await ehrChoices(options, context.directory),
      };
    case "episode-picker": {
      const { ehrId } = resolution.context;
      return {
        ...base,
        ...problem,
        step,
        ...(ehrId === undefined ? {} : { ehrId }),
        choices: ehrId === undefined ? [] : await context.directory.episodes(ehrId),
      };
    }
    default: {
      const unreachable: never = step;
      return unreachable;
    }
  }
}
