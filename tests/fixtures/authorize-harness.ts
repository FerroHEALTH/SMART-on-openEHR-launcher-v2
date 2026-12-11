// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { ehrIdSchema, episodeIdSchema } from "../../src/lib/launch/ids";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import {
  type AuthorizeContext,
  type AuthorizePath,
  authorize,
} from "../../src/server/authorize/authorize";
import type { AuthorizeOutcome } from "../../src/server/authorize/outcome";
import { toResponse } from "../../src/server/authorize/response";
import { fixedClock } from "../../src/server/clock";
import type { Feature } from "../../src/server/discovery/features";
import type { SealingKeys, SigningKeys } from "../../src/server/keys/key-ring";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { generateSigningKey } from "../../src/server/keys/signing-key";
import { encodeLaunchValue, encodeOptionsCode } from "../../src/server/launch/codec";
import type { RemoteContext } from "../../src/server/remote-cdr/context";
import { AUTH_ORIGIN, T0 } from "./authorize";
import { EHR_1, EPISODE_1 } from "./launch-options";
import { testOrigin } from "./origin";
import { testPeople } from "./people";
import { testSealText } from "./test-keys";

/** Keys, a context and request runners for the authorize tests. */
export interface AuthorizeHarness {
  readonly sealing: SealingKeys;
  readonly signing: SigningKeys;
  context(at?: number, features?: ReadonlySet<Feature>): AuthorizeContext;
  outcome(
    request: Request,
    path: AuthorizePath,
    at?: number,
    features?: ReadonlySet<Feature>,
  ): Promise<AuthorizeOutcome>;
  run(
    request: Request,
    path: AuthorizePath,
    at?: number,
    features?: ReadonlySet<Feature>,
  ): Promise<Response>;
  /** Seals untrusted options as a `/sim/{code}` code at `T0`. */
  simCode(input: Record<string, unknown>): Promise<string>;
  /** Encodes a `launch` value for `EHR_1` and `EPISODE_1` at `at`. */
  launchValue(input: Record<string, unknown>, at?: number): Promise<string>;
  /** Sets the remote CDR context every later request runs with; `undefined` is mode off. */
  setRemote(remote: RemoteContext | undefined): void;
  /** The remote CDR context the requests run with. */
  remote(): RemoteContext | undefined;
}

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`fixture refused: ${JSON.stringify(result.error)}`);
  return result.value;
}

/** Creates the harness with throwaway keys. */
export async function createAuthorizeHarness(): Promise<AuthorizeHarness> {
  const sealing: SealingKeys = { current: await importSealingKey(testSealText(), "test") };
  const signing: SigningKeys = { current: await generateSigningKey() };
  let remote: RemoteContext | undefined;
  const context = (at = T0, features: ReadonlySet<Feature> = new Set()): AuthorizeContext => ({
    origin: testOrigin(AUTH_ORIGIN),
    sealing,
    signing,
    clock: fixedClock(at),
    features,
    people: testPeople,
    remote,
  });
  const outcome = (
    request: Request,
    path: AuthorizePath,
    at?: number,
    features?: ReadonlySet<Feature>,
  ) => authorize(request, path, context(at, features));
  return {
    sealing,
    signing,
    context,
    outcome,
    run: async (request, path, at, features) =>
      toResponse(await outcome(request, path, at, features), request.method),
    setRemote: (next) => {
      remote = next;
    },
    remote: () => remote,
    simCode: async (input) =>
      value(await encodeOptionsCode(sealing, value(parseLaunchOptions(input)), fixedClock(T0))),
    launchValue: async (input, at = T0) =>
      value(
        await encodeLaunchValue(
          sealing,
          value(parseLaunchOptions(input)),
          { ehrId: ehrIdSchema.parse(EHR_1), episodeId: episodeIdSchema.parse(EPISODE_1) },
          fixedClock(at),
        ),
      ),
  };
}
