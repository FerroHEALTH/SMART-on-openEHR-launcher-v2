#!/usr/bin/env node

// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The entry of `pnpm configure` (scripts/dev/configure-lib.ts): run it from the repository root.

import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { transportFetch } from "../../src/server/cdr/fetch.ts";
import { agentFor } from "../../src/server/cdr/trust.ts";
import { CDR_CHECK_TIMEOUT_MS } from "./check-cdr.ts";
import { type Ask, ConfigureError, parseConfigureArgs, runConfigure } from "./configure-lib.ts";

/** Asks on the terminal; a secret answer is not echoed. */
function terminalAsk(): { ask: Ask; close: () => void } {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!muted) process.stdout.write(chunk);
      done();
    },
  });
  // No history: the answers include the CDR password.
  const rl = createInterface({
    input: process.stdin,
    output,
    terminal: process.stdin.isTTY,
    historySize: 0,
  });
  const ask: Ask = async (question, secret) => {
    if (!secret) return rl.question(question);
    // The prompt goes out before the output is muted, so only the typed password is hidden.
    process.stdout.write(question);
    muted = true;
    try {
      return await rl.question("");
    } finally {
      muted = false;
      process.stdout.write("\n");
    }
  };
  return { ask, close: () => rl.close() };
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

const argv = process.argv.slice(2);
let terminal: ReturnType<typeof terminalAsk> | undefined;
try {
  const options = parseConfigureArgs(argv);
  const interactive = !options.help && !options.yes && !options.passwordFromStdin;
  if (interactive && !process.stdin.isTTY) {
    throw new ConfigureError(
      "it asks questions, but standard input is not a terminal: pass --yes with the flags (see --help)",
    );
  }
  terminal = interactive ? terminalAsk() : undefined;
  process.exitCode = await runConfigure(argv, {
    root: process.cwd(),
    ask: terminal?.ask,
    readStdin,
    stdinIsTerminal: process.stdin.isTTY === true,
    // The check goes through the server's own transport and agent rules.
    cdrFetch: (trust) => {
      const agent = agentFor(trust);
      return transportFetch({
        connectTimeoutMs: CDR_CHECK_TIMEOUT_MS,
        requestTimeoutMs: CDR_CHECK_TIMEOUT_MS,
        ...(agent === undefined ? {} : { agent }),
      });
    },
    env: process.env,
    log: (line) => process.stdout.write(`${line}\n`),
  });
} catch (error) {
  if (!(error instanceof ConfigureError)) throw error;
  console.error(`pnpm configure: ${error.message}`);
  process.exitCode = 1;
} finally {
  terminal?.close();
}
