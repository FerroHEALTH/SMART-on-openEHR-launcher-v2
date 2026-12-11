// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import {
  type LaunchOptions,
  REQUEST_SIMULATED_ERRORS,
  type RequestSimulatedError,
  type SimulatedError,
} from "../../lib/launch/options";

/** Whether the launch options ask for `error`; a launch that chose no error never simulates one. */
export function simulates(options: LaunchOptions, error: SimulatedError): boolean {
  return options.simulatedError === error;
}

/**
 * Returns the simulated error the proxy must answer for the tokens of a launch, or `undefined`
 * when the launch chose none of the request-time errors.
 */
export function requestSimulatedError(options: LaunchOptions): RequestSimulatedError | undefined {
  return REQUEST_SIMULATED_ERRORS.find((error) => error === options.simulatedError);
}

/**
 * Returns the access token claims that carry a request-time simulated error: `sim_error` when the
 * launch chose one, else none.
 */
export function simulatedErrorClaim(options: LaunchOptions): { readonly sim_error?: string } {
  const error = requestSimulatedError(options);
  // NOTE: RFC 9068 §2.2.2, a private claim; no specification governs this: our own design (#24),
  // the token's signature lets the proxy trust the claim without trusting the app.
  return error === undefined ? {} : { sim_error: error };
}

/**
 * Returns the `error_description` of a simulated error: the problem, then that the launch options
 * asked for it, so a developer never mistakes it for a defect of the request.
 */
export function simulatedDescription(error: SimulatedError, problem: string): string {
  return `${problem}: simulated by the launch options (simulatedError ${error})`;
}
