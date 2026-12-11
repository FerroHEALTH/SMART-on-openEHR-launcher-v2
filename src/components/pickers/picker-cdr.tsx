// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext } from "react";
import type { RemoteCdrChoice } from "@/lib/launch/options";

const PickerCdrContext = createContext<RemoteCdrChoice | undefined>(undefined);

/** Gives the pickers below it the CDR they read: a CDR the developer named, or the configured one. */
export const PickerCdrProvider = PickerCdrContext.Provider;

/** Returns the CDR the pickers read; `undefined` is the configured CDR. */
export function usePickerCdr(): RemoteCdrChoice | undefined {
  return useContext(PickerCdrContext);
}
