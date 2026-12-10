// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

export { decodeScopeIdSegment, encodeScopeId, type IdEncodingProblem } from "./encoding";
export {
  type Grant,
  type GrantCircumstances,
  grantScopes,
  type NarrowedScope,
  narrowForRefresh,
  narrowToRegistration,
  type WithheldReason,
  type WithheldScope,
} from "./grant";
export {
  coveringScope,
  formatPattern,
  patternContains,
  type ResourceRequest,
  setCovers,
} from "./match";
export { parseScope, parseScopeToken, serializeScopeSet, toScopeSet } from "./parse";
export * from "./types";
