// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { parseStrictJson } from "@/lib/json/strict-parse";
import { type HttpAnswer, resultSetOf } from "@/lib/sample-app/proxy-call";
import { AqlBlock, asJsonText, JsonBlock } from "./json-block";

/** Returns the one-line summary a live region announces for an answer. */
export function answerSummary(what: string, answer: HttpAnswer): string {
  const status = `status ${answer.status}`;
  const rows = resultSetOf(answer.json)?.rows.length;
  if (answer.status >= 200 && answer.status < 300) {
    return rows === undefined
      ? `${what}: answered ${status}.`
      : `${what}: answered ${status} with ${rows} ${rows === 1 ? "row" : "rows"}.`;
  }
  const error = answer.challenge?.params["error"];
  return `${what}: refused with ${status}${error === undefined ? "" : `, error ${error}`}.`;
}

function Challenge({ answer }: Readonly<{ answer: HttpAnswer }>) {
  const challenge = answer.challenge;
  if (challenge === undefined) return null;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-sm font-medium">
        WWW-Authenticate challenge ({challenge.scheme}, RFC 6750 section 3)
      </h4>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        {Object.entries(challenge.params).map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="font-mono">{name}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ResultTable({ answer, label }: Readonly<{ answer: HttpAnswer; label: string }>) {
  const resultSet = resultSetOf(answer.json);
  if (resultSet === undefined) return null;
  if (resultSet.rows.length === 0) {
    return <p className="text-sm">The query returned no rows.</p>;
  }
  // Columns are positional and their names may repeat, so the position is their identity.
  const columns = resultSet.columns.map((name, position) => ({
    id: `${position}:${name}`,
    name,
    position,
  }));
  return (
    <div className="min-w-0 overflow-x-auto">
      <Table>
        <TableCaption>
          {label}: {resultSet.rows.length} {resultSet.rows.length === 1 ? "row" : "rows"}
        </TableCaption>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column.id}>{column.name}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {resultSet.rows.map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: result rows have no identity of their own
            <TableRow key={rowIndex}>
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  className="font-mono text-xs break-all whitespace-normal"
                >
                  {asJsonText(row[column.position] ?? null)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Returns the AQL text a request sent as `q`, or `undefined` (ITS-REST 1.1.0, Query API). */
function sentQuery(answer: HttpAnswer): string | undefined {
  const body = answer.request.body;
  if (body === undefined) return undefined;
  const parsed = parseStrictJson(body);
  if (!parsed.ok || typeof parsed.value !== "object" || parsed.value === null) return undefined;
  if (!("q" in parsed.value)) return undefined;
  return typeof parsed.value.q === "string" ? parsed.value.q : undefined;
}

/**
 * Shows what the proxy answered one call: the status with an icon, the request, the AQL it
 * sent, the challenge, the rows and the body.
 */
export function HttpAnswerView({ what, answer }: Readonly<{ what: string; answer: HttpAnswer }>) {
  const success = answer.status >= 200 && answer.status < 300;
  const query = sentQuery(answer);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="flex items-start gap-2 text-sm">
        {success ? (
          <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
        ) : (
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
        )}
        <span className="min-w-0 break-words">
          <span className="font-medium">
            {success ? "Answered" : "Refused"} with status {answer.status}
          </span>
          :{" "}
          <code className="rounded-sm bg-muted px-1 py-0.5 break-all">
            {answer.request.method} {answer.request.url}
          </code>
        </span>
      </p>
      {query === undefined ? null : <AqlBlock label={`${what}: AQL sent`} query={query} />}
      <Challenge answer={answer} />
      <ResultTable answer={answer} label={what} />
      <JsonBlock
        label={`${what}: response body`}
        value={answer.json ?? (answer.bodyText === "" ? "(empty body)" : answer.bodyText)}
      />
    </div>
  );
}
