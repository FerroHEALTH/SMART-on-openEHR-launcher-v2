// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { meaningOf, UNKNOWN_FIELD } from "@/lib/sample-app/explain";
import { ACCESS_TOKEN_CLAIMS, ID_TOKEN_CLAIMS, TOKEN_RESPONSE_FIELDS } from "./field-meanings";

describe("the field tables", () => {
  it("explains every token response member SMART App Launch 2.2 and SMART on openEHR name", () => {
    for (const name of [
      "access_token",
      "token_type",
      "expires_in",
      "scope",
      "id_token",
      "refresh_token",
      "ehrId",
      "episodeId",
      "need_patient_banner",
      "smart_style_url",
    ]) {
      expect(meaningOf(TOKEN_RESPONSE_FIELDS, name).source).not.toBe("");
    }
  });

  it("explains the required claims of an access token (RFC 9068 §2.2) and an id_token (OpenID Connect Core 1.0 §2)", () => {
    for (const name of ["iss", "exp", "aud", "sub", "client_id", "iat", "jti"]) {
      expect(meaningOf(ACCESS_TOKEN_CLAIMS, name)).not.toBe(UNKNOWN_FIELD);
    }
    for (const name of ["iss", "sub", "aud", "exp", "iat", "nonce"]) {
      expect(meaningOf(ID_TOKEN_CLAIMS, name)).not.toBe(UNKNOWN_FIELD);
    }
  });
});
