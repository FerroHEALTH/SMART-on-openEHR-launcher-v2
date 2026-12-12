// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The njs handlers of the launcher's TLS front in the OpenID Foundation lane
// (oidf/nginx-launcher.conf). The suite's OpenID Provider plans send no `aud`
// and no PKCE, both of which SMART App Launch 2.2 requires of every app, so
// the front adds what a SMART app would send before the launcher reads the
// request: `aud` and an S256 `code_challenge` on an authorize request that
// lacks them, and the matching `code_verifier` on an authorization code grant
// that lacks one. A parameter the suite sends itself is never touched, and the
// launcher's own checks are unchanged. No specification governs the front:
// our own design.

import crypto from "crypto";
import qs from "querystring";

// The launcher's external origin, which oidf/nginx-launcher.conf serves.
const origin = "https://localhost.emobix.co.uk:9443";

// NOTE: RFC 7636 section 4.1 and 4.2: a verifier of 43 to 128 unreserved characters, made by
// scripts/oidf/lane.sh for the run, and its challenge BASE64URL(SHA256(verifier)).
const verifier = process.env.OIDF_PKCE_VERIFIER || "";
const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

function has(params, name) {
  return params[name] !== undefined;
}

function append(raw, extra) {
  return raw === "" ? extra : `${raw}&${extra}`;
}

// The issuer the request is addressed to: the origin and its `/sim/{code}`.
function issuerOf(uri) {
  return origin + uri.replace(/\/auth\/(authorize|token)$/, "");
}

function failed(r, message) {
  r.error(`oidf front: ${message}`);
  r.return(500, `oidf front: ${message}\n`);
}

// Passes the request on to the launcher with the query ARGS and the BODY, and
// answers the client with the launcher's status, headers and body unchanged.
async function forward(r, args, body) {
  const options = { method: r.method, args };
  if (body !== undefined) options.body = body;
  let reply;
  try {
    reply = await r.subrequest(`/_launcher${r.uri}`, options);
  } catch (e) {
    failed(r, `the launcher did not answer: ${e.message}`);
    return;
  }
  for (const name in reply.headersOut) {
    const lower = name.toLowerCase();
    if (lower === "content-length" || lower === "transfer-encoding" || lower === "connection") {
      continue;
    }
    r.headersOut[name] = reply.headersOut[name];
  }
  r.status = reply.status;
  r.sendHeader();
  if (reply.responseBuffer) r.send(reply.responseBuffer);
  r.finish();
}

// The authorize endpoint, by GET (the query) or POST (the form body).
async function authorize(r) {
  if (verifier.length < 43) {
    failed(r, "OIDF_PKCE_VERIFIER is not set to a verifier of at least 43 characters");
    return;
  }
  const post = r.method === "POST";
  const raw = (post ? r.requestText : r.variables.args) || "";
  const params = qs.parse(raw);
  let added = raw;
  if (!has(params, "aud")) {
    added = append(added, `aud=${encodeURIComponent(issuerOf(r.uri))}`);
  }
  if (!has(params, "code_challenge") && !has(params, "code_challenge_method")) {
    added = append(added, `code_challenge=${challenge}&code_challenge_method=S256`);
  }
  if (post) {
    await forward(r, r.variables.args || "", added);
  } else {
    await forward(r, added, undefined);
  }
}

// The token endpoint: the verifier joins an authorization code grant only.
async function token(r) {
  const raw = r.requestText || "";
  const params = qs.parse(raw);
  const body =
    params.grant_type === "authorization_code" && !has(params, "code_verifier")
      ? append(raw, `code_verifier=${verifier}`)
      : raw;
  await forward(r, r.variables.args || "", body);
}

export default { authorize, token };
