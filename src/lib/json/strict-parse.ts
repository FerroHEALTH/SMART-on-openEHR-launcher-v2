// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../result";

/** Why a JSON text was refused by {@link parseStrictJson}. */
export type StrictJsonError =
  | { readonly kind: "syntax"; readonly description: string; readonly cause: unknown }
  | {
      readonly kind: "duplicate-member";
      /** The repeated member name, unescaped. */
      readonly member: string;
      /**
       * Where the repeating object sits: each member name or array index after a `/`, with `~`
       * written `~0` and `/` written `~1`; `""` is the top level.
       */
      readonly path: string;
      readonly description: string;
    };

type Frame =
  | {
      readonly kind: "object";
      readonly names: Set<string>;
      expectingName: boolean;
      name: string;
    }
  | { readonly kind: "array"; index: number };

function pointerSegment(segment: string): string {
  return segment.replaceAll("~", "~0").replaceAll("/", "~1");
}

function pointerOf(frames: readonly Frame[]): string {
  return frames
    .map((frame) => `/${frame.kind === "object" ? pointerSegment(frame.name) : frame.index}`)
    .join("");
}

/** Returns the index of the `"` that closes the string opening at `start`, in valid JSON. */
function endOfString(text: string, start: number): number {
  let at = start + 1;
  while (text.charAt(at) !== '"') {
    at += text.charAt(at) === "\\" ? 2 : 1;
  }
  return at;
}

/**
 * Finds the first object member name repeated within one object, scanning a text that is already
 * known to be valid JSON. Names compare after unescaping, so `"a"` and `"a"` are the same.
 */
function firstDuplicate(text: string): { member: string; path: string } | undefined {
  const frames: Frame[] = [];
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    const top = frames.at(-1);
    switch (char) {
      case '"': {
        const end = endOfString(text, at);
        if (top?.kind === "object" && top.expectingName) {
          const name: unknown = JSON.parse(text.slice(at, end + 1));
          if (typeof name !== "string") throw new TypeError("a JSON member name is a string");
          if (top.names.has(name)) {
            return { member: name, path: pointerOf(frames.slice(0, -1)) };
          }
          top.names.add(name);
          top.name = name;
          top.expectingName = false;
        }
        at = end;
        break;
      }
      case "{":
        frames.push({ kind: "object", names: new Set(), expectingName: true, name: "" });
        break;
      case "[":
        frames.push({ kind: "array", index: 0 });
        break;
      case "}":
      case "]":
        frames.pop();
        break;
      case ",":
        if (top?.kind === "object") top.expectingName = true;
        else if (top?.kind === "array") top.index += 1;
        break;
      default:
        break;
    }
  }
  return undefined;
}

/**
 * Parses a JSON text and refuses one whose objects repeat a member name, at any depth.
 *
 * RFC 8259 §4 leaves a repeated name's meaning to each receiver, so a strict receiver refuses it
 * rather than guess which value the sender meant; `JSON.parse` keeps the last one silently.
 *
 * @returns The parsed value, still `unknown` until the caller's schema parses it.
 */
export function parseStrictJson(text: string): Result<unknown, StrictJsonError> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    return err({ kind: "syntax", description: "the text is not JSON (RFC 8259 section 2)", cause });
  }
  const duplicate = firstDuplicate(text);
  if (duplicate !== undefined) {
    const where =
      duplicate.path === "" ? "the top-level object" : `the object at \`${duplicate.path}\``;
    return err({
      kind: "duplicate-member",
      member: duplicate.member,
      path: duplicate.path,
      description: `the member \`${duplicate.member}\` appears more than once in ${where} (RFC 8259 section 4)`,
    });
  }
  return ok(value);
}
