// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { buildInfoKeys, buildInfoQueryOptions } from "./queries";

describe("buildInfoQueryOptions", () => {
  it("keys the query from the factory and never lets it go stale", () => {
    const options = buildInfoQueryOptions();
    expect(options.queryKey).toEqual(buildInfoKeys.all);
    expect(options.staleTime).toBe(Number.POSITIVE_INFINITY);
  });
});
