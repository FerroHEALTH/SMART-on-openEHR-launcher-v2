// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { testOrigin } from "../../../tests/fixtures/origin";
import { launcherEndpoints } from "./endpoints";

describe("launcherEndpoints", () => {
  it("builds the issuer, discovery URL and org.openehr.rest base under the plain issuer", () => {
    const origin = testOrigin("https://launch.example.org");
    expect(launcherEndpoints(origin)).toEqual({
      issuer: "https://launch.example.org",
      discoveryUrl: "https://launch.example.org/.well-known/smart-configuration",
      proxyBaseUrl: "https://launch.example.org/openehr/rest/v1",
    });
  });
});
