// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** The URL prefixes the CDR writes, and the proxy base they become. */
export interface UrlRewrite {
  /** `CDR_BASE_URL`, and `CDR_PUBLIC_BASE_URL` when set, each without a trailing slash. */
  readonly cdrBases: readonly string[];
  /** The proxy base of the request's issuer, `{iss}/openehr/rest/v1`. */
  readonly proxyBase: string;
}

function below(value: string, prefix: string): string | undefined {
  if (!value.startsWith(prefix)) return undefined;
  const rest = value.slice(prefix.length);
  return rest === "" || /^[/?#]/.test(rest) ? rest : undefined;
}

/**
 * Rewrites a URL the CDR wrote to the same resource under the proxy base, or returns `undefined`
 * when it points outside every CDR base.
 *
 * An absolute URL under `CDR_BASE_URL` or `CDR_PUBLIC_BASE_URL`, and a reference that resolves
 * under `CDR_BASE_URL` against the CDR request (a path-absolute one, as FerroEHR writes), are
 * rewritten; a prefix matches only up to a `/`, `?` or `#`.
 */
export function rewriteCdrUrl(
  value: string,
  requestUrl: URL,
  rewrite: UrlRewrite,
): string | undefined {
  for (const base of rewrite.cdrBases) {
    const rest = below(value, base);
    if (rest !== undefined) return `${rewrite.proxyBase}${rest}`;
  }
  if (!URL.canParse(value, requestUrl)) return undefined;
  const resolved = new URL(value, requestUrl).href;
  for (const base of rewrite.cdrBases) {
    const rest = below(resolved, base);
    if (rest !== undefined) return `${rewrite.proxyBase}${rest}`;
  }
  return undefined;
}

/**
 * Rewrites `meta._href` of an AQL result set in place (ITS-REST 1.1.0,
 * `schemas/query/ResultSetMetadata.yaml`), dropping it when it points outside the CDR bases.
 */
export function rewriteResultHref(body: unknown, requestUrl: URL, rewrite: UrlRewrite): void {
  if (typeof body !== "object" || body === null || !("meta" in body)) return;
  const meta = body.meta;
  if (typeof meta !== "object" || meta === null || !("_href" in meta)) return;
  const href = meta._href;
  if (typeof href !== "string") return;
  const rewritten = rewriteCdrUrl(href, requestUrl, rewrite);
  if (rewritten === undefined) {
    Reflect.deleteProperty(meta, "_href");
  } else {
    Reflect.set(meta, "_href", rewritten);
  }
}

/**
 * Removes every echo of the CDR credential from a text, so no relayed header or body carries it.
 */
export function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    out = out.split(secret).join("[redacted]");
  }
  return out;
}

/**
 * Returns a stream transform that removes every echo of the CDR credential from a body and errors
 * once more than `maxBytes` octets have passed.
 *
 * It holds back the last octets of each chunk, one fewer than the longest secret, so a secret
 * split across two chunks is still found.
 */
export function relayTransform(
  secrets: readonly string[],
  maxBytes: number,
): TransformStream<Uint8Array, Uint8Array> {
  const patterns = secrets.map((secret) => Buffer.from(secret, "utf8"));
  const keep = Math.max(0, ...patterns.map((p) => p.length - 1));
  const mask = Buffer.from("[redacted]", "utf8");
  let tail: Buffer = Buffer.alloc(0);
  let total = 0;
  const scrub = (data: Buffer): Buffer => {
    let out: Buffer = data;
    for (const pattern of patterns) {
      const parts: Buffer[] = [];
      let from = 0;
      for (let at = out.indexOf(pattern, from); at >= 0; at = out.indexOf(pattern, from)) {
        parts.push(out.subarray(from, at), mask);
        from = at + pattern.length;
      }
      parts.push(out.subarray(from));
      out = Buffer.concat(parts);
    }
    return out;
  };
  return new TransformStream({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > maxBytes) {
        controller.error(new RangeError(`the CDR answer exceeds ${maxBytes} octets`));
        return;
      }
      const data = scrub(Buffer.concat([tail, Buffer.from(chunk)]));
      const cut = Math.max(0, data.length - keep);
      tail = data.subarray(cut);
      if (cut > 0) controller.enqueue(new Uint8Array(data.subarray(0, cut)));
    },
    flush(controller) {
      if (tail.length > 0) controller.enqueue(new Uint8Array(scrub(tail)));
    },
  });
}
