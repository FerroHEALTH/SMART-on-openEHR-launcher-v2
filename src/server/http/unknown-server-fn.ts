// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

const UNKNOWN_SERVER_FN_MESSAGE = "Not Found: the launcher has no server function with this id";

/** The body of the 404 a call to a server function id the launcher does not serve gets. */
export const UNKNOWN_SERVER_FN_BODY = `${UNKNOWN_SERVER_FN_MESSAGE}.\n`;

/**
 * The messages Start's server function lookup throws for an id the client may not call: one the
 * build holds no function for, and one only the server references.
 */
const UNKNOWN_ID_PREFIXES = [
  "Server function info not found for ",
  "Server function not accessible from client: ",
] as const;

/** Returns the plain 404 of a server function id the launcher does not serve (RFC 9110 §15.5.5). */
export function unknownServerFnResponse(): Response {
  return new Response(UNKNOWN_SERVER_FN_BODY, {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Says whether `error` is Start's refusal to look up the server function id of `pathname`: an
 * `Error` whose message is one of the lookup's own, naming an id that is a segment of the path.
 */
export function isUnknownServerFnError(error: unknown, pathname: string): boolean {
  if (!(error instanceof Error)) return false;
  const segments = pathname.split("/");
  return UNKNOWN_ID_PREFIXES.some((prefix) => {
    if (!error.message.startsWith(prefix)) return false;
    const id = error.message.slice(prefix.length);
    return id !== "" && segments.includes(id);
  });
}

/**
 * Runs `next` for a server function call and answers Start's refusal to look its id up with a
 * plain 404; a router request, and any other error, pass on unchanged.
 */
export async function answerUnknownServerFn<T>(
  handlerType: "serverFn" | "router",
  pathname: string,
  next: () => T,
): Promise<Awaited<T> | Response> {
  if (handlerType !== "serverFn") return await next();
  try {
    return await next();
  } catch (error) {
    // NOTE: RFC 9110 §15.5.5: an id with no function names no resource, so it is the client's
    // 404; Start throws a plain Error for it and exports no lookup, so the message is the signal.
    if (isUnknownServerFnError(error, pathname)) return unknownServerFnResponse();
    throw error;
  }
}
