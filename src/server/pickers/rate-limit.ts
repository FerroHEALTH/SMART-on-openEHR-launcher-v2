// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { systemClock } from "../clock";
import { type AddressLimiter, createAddressLimiter } from "../remote-cdr/rate-limit";

/**
 * The picker reads of the configured CDR one client address may make a minute, four times that
 * for its IPv6 /48 or IPv4 /24 (#248, decision R24).
 *
 * Twice the remote default of `REMOTE_CDR_REQUESTS_PER_MINUTE`: a read of the launcher's own CDR
 * is cheap, a server render of the launch form counts two (the EHR list and the
 * CDR's `OPTIONS /`), and the pickers cache each answer
 * for 60 s and debounce what a person types, so a person browsing makes a few reads a minute.
 */
export const CONFIGURED_PICKER_READS_PER_MINUTE = 600;

let limiter: AddressLimiter | undefined;

/** Returns the one limiter of configured-CDR picker reads of the server process. */
export function getConfiguredPickerLimiter(): AddressLimiter {
  limiter ??= createAddressLimiter(CONFIGURED_PICKER_READS_PER_MINUTE, systemClock);
  return limiter;
}
