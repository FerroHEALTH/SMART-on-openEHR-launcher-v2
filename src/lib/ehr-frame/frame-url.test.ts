// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ehrFrameCsp, ehrFrameUrl } from "./frame-url";

describe("ehrFrameUrl", () => {
  it("puts the app's launch URL, iss and launch included, in the frame's app parameter", () => {
    const app = "https://app.example.test/launch?iss=https%3A%2F%2Fl.example.test&launch=abc";
    const url = new URL(ehrFrameUrl("https://l.example.test", app));
    expect(url.origin + url.pathname).toBe("https://l.example.test/ehr");
    expect(url.searchParams.get("app")).toBe(app);
  });
});

describe("ehrFrameCsp (CSP Level 3, frame-src and frame-ancestors)", () => {
  it("frames only the app's origin and the launcher's own, and is framed by nobody", () => {
    expect(ehrFrameCsp("https://app.example.test:8443/launch?iss=x")).toBe(
      "frame-src 'self' https://app.example.test:8443; frame-ancestors 'none'",
    );
  });

  it("admits an http app on a loopback host", () => {
    expect(ehrFrameCsp("http://127.0.0.1:5173/launch")).toBe(
      "frame-src 'self' http://127.0.0.1:5173; frame-ancestors 'none'",
    );
  });

  it.each([
    ["no app", null],
    ["a plain http app", "http://app.example.test/launch"],
    ["a javascript URL", "javascript:alert(1)"],
    ["a relative URL", "/launch"],
  ])("frames nothing for %s", (_, app) => {
    expect(ehrFrameCsp(app)).toBe("frame-src 'none'; frame-ancestors 'none'");
  });
});
