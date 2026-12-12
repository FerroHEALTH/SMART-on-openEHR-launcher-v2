// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { directStandaloneInput, locationQuery, T0 } from "../../../../tests/fixtures/authorize";
import { EHR_1 } from "../../../../tests/fixtures/launch-options";
import {
  Browser,
  browser,
  codeOf,
  context,
  stepsInput,
  view,
} from "../../../../tests/fixtures/steps-browser";
import { parseLaunchOptions } from "../../../lib/launch/options";
import { parseScope } from "../../../lib/scopes";
import { fixedClock } from "../../clock";
import type { InteractiveOptions } from "../client";
import { resolveInteraction } from "../interaction";
import { toStepsResponse } from "./response";

// A skipped sign-in happened when the launch options were sealed, at T0 (decision D12).

const skipped = () =>
  stepsInput({ skipLogin: true, practitionerIds: ["practitioner-01"], ehrIds: [EHR_1] });

/** A browser that carries the cookies of `from` to the same steps URL at another time. */
function later(from: Browser, at: number): Browser {
  const next = new Browser(from.url, context(at));
  for (const [name, value] of from.jar) next.jar.set(name, value);
  return next;
}

describe("the steps of a launch with a skipped sign-in", () => {
  it("send prompt=login back to authorize, which refuses it (OIDC Core 1.0 §3.1.2.1)", async () => {
    const b = await browser(skipped(), { prompt: "login" });
    const result = await b.get();
    expect(result.outcome).toMatchObject({ kind: "resume" });
  });

  it("answer login_required when max_age passes while the consent page is open (OIDC Core 1.0 §3.1.2.1)", async () => {
    const first = await browser(skipped(), { max_age: "100" }, context(T0 + 50));
    const consent = view(await first.get());
    expect(consent.step).toBe("consent");
    const result = await later(first, T0 + 101).post({
      step_token: consent.token,
      decision: "approve",
    });
    const response = toStepsResponse(result, "POST");
    expect(response.status).toBe(303);
    const query = locationQuery(response);
    expect(query.get("error")).toBe("login_required");
    expect(query.get("state")).toBe("st-1");
    expect(query.has("code")).toBe(false);
  });

  it("issue the code at max_age exactly, with the sealed instant as auth_time", async () => {
    const first = await browser(skipped(), { max_age: "100" }, context(T0 + 50));
    const consent = view(await first.get());
    const result = await later(first, T0 + 100).post({
      step_token: consent.token,
      decision: "approve",
    });
    expect(await codeOf(result)).toMatchObject({ auth_time: T0 });
  });
});

describe("resolveInteraction", () => {
  it("throws for a skipped sign-in without the instant its launch options were sealed", () => {
    const options = parseLaunchOptions(directStandaloneInput());
    const granted = parseScope("openid");
    if (!options.ok || !granted.ok || options.value.launchType === "backend-service") {
      throw new Error("fixture refused");
    }
    const interactive: InteractiveOptions = options.value;
    expect(() =>
      resolveInteraction(
        {
          options: interactive,
          clientId: "my-app",
          granted: granted.value,
          session: undefined,
          oidc: undefined,
        },
        fixedClock(T0),
      ),
    ).toThrow(/instant its launch options were sealed/);
  });
});
