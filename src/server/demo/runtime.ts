// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { getFixture } from "../fixture/runtime";
import { type PeopleDirectory, peopleFromFixture } from "./people";

let people: Promise<PeopleDirectory> | undefined;

/** Returns the simulated users of the process's launch fixture, built on the first call. */
export function getPeople(): Promise<PeopleDirectory> {
  people ??= getFixture().then(peopleFromFixture);
  return people;
}
