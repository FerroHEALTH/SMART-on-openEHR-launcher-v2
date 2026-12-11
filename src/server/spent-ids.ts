// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { NumericDate } from "./clock";

/**
 * What a spent id names: an authorization code, a refresh token, a revoked refresh family, or a
 * client assertion's `iss` and `jti`.
 *
 * Each kind has its own namespace, so a code `jti` never collides with a refresh token `jti`.
 */
export type SpentKind = "code" | "refresh" | "family" | "assertion";

/**
 * The in-process store of spent ids (decision D2): a code used once, a refresh token rotated
 * away, a refresh family revoked, a client assertion used once. Each entry is dropped once the artefact it guards has expired.
 *
 * It holds no launch data, is lost on restart and requires one replica. No specification governs
 * the store: our own design, so that a code is refused when used twice (RFC 6749 §4.1.2) and a
 * spent refresh token is detected (RFC 9700 §4.14.2).
 */
export class SpentIdStore {
  readonly #entries = new Map<string, NumericDate>();

  /**
   * Marks an id as spent until `until`, and tells whether it was fresh.
   *
   * The check and the mark happen in one synchronous step, so two concurrent requests that
   * present the same id cannot both see it fresh.
   *
   * @returns `true` when the id was not spent before, `false` when it was.
   */
  spend(kind: SpentKind, id: string, until: NumericDate, now: NumericDate): boolean {
    this.#prune(now);
    const key = `${kind}:${id}`;
    if (this.#entries.has(key)) return false;
    this.#entries.set(key, until);
    return true;
  }

  /** Tells whether an id is spent and its entry has not expired. */
  isSpent(kind: SpentKind, id: string, now: NumericDate): boolean {
    this.#prune(now);
    return this.#entries.has(`${kind}:${id}`);
  }

  /** Returns how many entries the store holds at `now`, for tests and health checks. */
  size(now: NumericDate): number {
    this.#prune(now);
    return this.#entries.size;
  }

  #prune(now: NumericDate): void {
    for (const [key, until] of this.#entries) {
      if (until <= now) this.#entries.delete(key);
    }
  }
}
