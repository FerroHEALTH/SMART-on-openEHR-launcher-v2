// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { LaunchOptions, SimulatedError } from "../../lib/launch/options";

/** Whether the launch options ask for `error`; a launch that chose no error never simulates one. */
export function simulates(options: LaunchOptions, error: SimulatedError): boolean {
  return options.simulatedError === error;
}

/**
 * Returns the `error_description` of a simulated error: the problem, then that the launch options
 * asked for it, so a developer never mistakes it for a defect of the request.
 */
export function simulatedDescription(error: SimulatedError, problem: string): string {
  return `${problem}: simulated by the launch options (simulatedError ${error})`;
}
