// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  answerUnknownServerFn,
  isUnknownServerFnError,
  UNKNOWN_SERVER_FN_BODY,
  unknownServerFnResponse,
} from "./unknown-server-fn";

const PATH = "/_serverFn/not-a-server-function";

function throwing(error: unknown): () => never {
  return () => {
    throw error;
  };
}

describe("unknownServerFnResponse", () => {
  it("is a plain 404 a cache does not keep (RFC 9110 §15.5.5)", async () => {
    const response = unknownServerFnResponse();
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(UNKNOWN_SERVER_FN_BODY);
  });
});

describe("isUnknownServerFnError", () => {
  it("recognises Start's lookup failure for an id with no function", () => {
    const error = new Error("Server function info not found for not-a-server-function");
    expect(isUnknownServerFnError(error, PATH)).toBe(true);
  });

  it("recognises Start's refusal of a function only the server references", () => {
    const error = new Error("Server function not accessible from client: not-a-server-function");
    expect(isUnknownServerFnError(error, PATH)).toBe(true);
  });

  it("refuses a lookup failure that names another id than the request's", () => {
    const error = new Error("Server function info not found for another-id");
    expect(isUnknownServerFnError(error, PATH)).toBe(false);
  });

  it("refuses a lookup failure that names no id", () => {
    expect(isUnknownServerFnError(new Error("Server function info not found for "), PATH)).toBe(
      false,
    );
  });

  it("refuses a module that did not resolve, which is the server's fault", () => {
    const error = new Error("Server function module not resolved for not-a-server-function");
    expect(isUnknownServerFnError(error, PATH)).toBe(false);
  });

  it("refuses a value that is no Error", () => {
    expect(isUnknownServerFnError("Server function info not found for x", "/_serverFn/x")).toBe(
      false,
    );
  });
});

describe("answerUnknownServerFn", () => {
  it("answers an unknown id of a server function call with the plain 404", async () => {
    const result = await answerUnknownServerFn(
      "serverFn",
      PATH,
      throwing(new Error("Server function info not found for not-a-server-function")),
    );
    expect(result).toBeInstanceOf(Response);
    expect(result instanceof Response ? result.status : undefined).toBe(404);
  });

  it("rethrows any other error of a server function call", async () => {
    const error = new Error("Server function module not resolved for not-a-server-function");
    await expect(answerUnknownServerFn("serverFn", PATH, throwing(error))).rejects.toBe(error);
  });

  it("leaves a router request alone, error and all", async () => {
    const error = new Error("Server function info not found for not-a-server-function");
    await expect(answerUnknownServerFn("router", PATH, throwing(error))).rejects.toBe(error);
  });

  it("passes a known function's answer on unchanged", async () => {
    const answer = new Response("ok");
    await expect(answerUnknownServerFn("serverFn", PATH, () => answer)).resolves.toBe(answer);
  });
});
