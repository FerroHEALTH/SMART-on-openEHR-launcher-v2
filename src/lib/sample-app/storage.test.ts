// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { BASE, memoryStore, ORIGIN } from "../../../tests/fixtures/sample-app";
import {
  clearSession,
  type PendingLaunch,
  readOpenSections,
  readSession,
  type SampleSession,
  saveOpenSections,
  savePending,
  saveSession,
  takePending,
} from "./storage";

const pending: PendingLaunch = {
  state: "state-1",
  iss: ORIGIN,
  clientId: "sample-app",
  launchType: "ehr",
  redirectUri: `${ORIGIN}/sample-app/callback`,
  scope: "launch openid",
  codeVerifier: "verifier",
  nonce: "nonce",
  authorizationEndpoint: `${ORIGIN}/auth/authorize`,
  tokenEndpoint: `${ORIGIN}/auth/token`,
  serviceBaseUrl: BASE,
};

const session: SampleSession = {
  iss: ORIGIN,
  clientId: "sample-app",
  launchType: "ehr",
  serviceBaseUrl: BASE,
  tokenEndpoint: `${ORIGIN}/auth/token`,
  grant: "authorization_code",
  receivedAt: 1_765_400_000,
  tokenResponseText: '{"access_token":"a"}',
  tokenResponse: { access_token: "a" },
  accessToken: "a",
};

describe("the pending launch", () => {
  it("is returned once, for its own state", () => {
    const store = memoryStore();
    savePending(store, pending);
    expect(takePending(store, "state-1")).toEqual(pending);
    expect(takePending(store, "state-1")).toBeUndefined();
  });

  it("is dropped for another state, so a forged answer cannot retry", () => {
    const store = memoryStore();
    savePending(store, pending);
    expect(takePending(store, "other")).toBeUndefined();
    expect(takePending(store, "state-1")).toBeUndefined();
  });

  it("is ignored when the stored text does not parse", () => {
    const store = memoryStore();
    store.setItem("smart-on-openehr-sample-app:pending", "{");
    expect(takePending(store, "state-1")).toBeUndefined();
  });
});

describe("the session", () => {
  it("round-trips and is forgotten on request", () => {
    const store = memoryStore();
    expect(readSession(store)).toBeUndefined();
    saveSession(store, session);
    expect(readSession(store)).toEqual(session);
    clearSession(store);
    expect(readSession(store)).toBeUndefined();
  });

  it("is ignored when it does not have the session's shape", () => {
    const store = memoryStore();
    store.setItem("smart-on-openehr-sample-app:session", '{"iss":1}');
    expect(readSession(store)).toBeUndefined();
  });
});

describe("the open detail sections", () => {
  it("round-trip, so a reload opens the same sections", () => {
    const store = memoryStore();
    expect(readOpenSections(store)).toEqual([]);
    saveOpenSections(store, ["access-token", "server"]);
    expect(readOpenSections(store)).toEqual(["access-token", "server"]);
  });

  it("are all closed when the kept value is not a list of section ids", () => {
    const store = memoryStore();
    store.setItem("smart-on-openehr-sample-app:open-sections", '["<script>"]');
    expect(readOpenSections(store)).toEqual([]);
    store.setItem("smart-on-openehr-sample-app:open-sections", "{");
    expect(readOpenSections(store)).toEqual([]);
  });
});
