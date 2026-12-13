// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ChevronRightIcon } from "lucide-react";
import { type ReactNode, Suspense, useId } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { type EhrId, type EpisodeId, episodeIdSchema } from "@/lib/launch/ids";
import type { EpisodeChoice, EpisodeListResult } from "@/lib/pickers/types";
import { err, ok } from "@/lib/result";
import { pickerQueries } from "@/server/pickers/queries";
import { CdrProblemAlert } from "./cdr-problem-alert";
import { IdEntry } from "./id-entry";
import { usePickerCdr } from "./picker-cdr";

// Item values no episode id can take: episode ids are printable ASCII only.
const NONE = "none—";
const ASK = "ask—";

/** The props of {@link EpisodePicker}: a controlled episode choice for one EHR. */
export interface EpisodePickerProps {
  /**
   * The one EHR the episode belongs to, or `undefined` while zero or several EHRs are picked.
   * The caller resets `value` when this changes.
   */
  readonly ehrId: EhrId | undefined;
  readonly value: EpisodeChoice;
  readonly onChange: (next: EpisodeChoice) => void;
}

function toItem(choice: EpisodeChoice): string {
  switch (choice.kind) {
    case "none":
      return NONE;
    case "ask":
      return ASK;
    case "episode":
      return choice.episodeId;
  }
}

function fromItem(item: string): EpisodeChoice {
  if (item === NONE) return { kind: "none" };
  if (item === ASK) return { kind: "ask" };
  const parsed = episodeIdSchema.safeParse(item);
  return parsed.success ? { kind: "episode", episodeId: parsed.data } : { kind: "none" };
}

function EpisodeSelect({
  value,
  onChange,
  description,
  children,
}: Readonly<{
  value: EpisodeChoice;
  onChange: (next: EpisodeChoice) => void;
  description: string;
  children?: ReactNode;
}>) {
  const id = useId();
  return (
    <Field>
      <FieldLabel htmlFor={id}>Episode</FieldLabel>
      <Select value={toItem(value)} onValueChange={(item) => onChange(fromItem(item))}>
        <SelectTrigger id={id} className="min-h-9 w-full" aria-describedby={`${id}-description`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No episode</SelectItem>
          <SelectItem value={ASK}>Ask during the launch</SelectItem>
          {children}
        </SelectContent>
      </Select>
      <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
    </Field>
  );
}

function describeList(list: Extract<EpisodeListResult, { ok: true }>): string {
  switch (list.directory) {
    case "none":
      return "This EHR has no directory, so it has no episodes. Type one in the episodeId field to use it anyway.";
    case "no-episodes-folder":
      return `This EHR's directory has no folder at ${list.episodesPath}. Type the path of another folder in the episodeId field.`;
    case "present":
      return list.episodes.length === 0
        ? `The folder ${list.episodesPath} of this EHR's directory holds no episodes.`
        : `The sub-folders of ${list.episodesPath} in this EHR's directory.`;
  }
}

function EpisodePickerBody({ ehrId, value, onChange }: EpisodePickerProps & { ehrId: EhrId }) {
  const queryClient = useQueryClient();
  const cdr = usePickerCdr();
  const list = useSuspenseQuery(pickerQueries.episodeList(ehrId, cdr));

  if (!list.data.ok) {
    return (
      <CdrProblemAlert
        title="The episodes could not be read"
        problem={list.data.problem}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }
  const { episodes, episodesPath } = list.data;
  const typed =
    value.kind === "episode" && !episodes.some((episode) => episode.episodeId === value.episodeId)
      ? value.episodeId
      : null;

  async function checkTyped(episodeId: EpisodeId): Promise<string | null> {
    const result = await queryClient.fetchQuery(pickerQueries.episodeCheck(ehrId, episodeId, cdr));
    return result.ok ? null : result.problem.message;
  }

  return (
    <div className="flex flex-col gap-3" aria-busy={list.isFetching}>
      <EpisodeSelect value={value} onChange={onChange} description={describeList(list.data)}>
        {episodes.map((episode) => (
          <SelectItem key={episode.episodeId} value={episode.episodeId}>
            <span className="flex flex-col">
              <span>{episode.label ?? episode.folderName}</span>
              <code className="font-mono text-xs text-muted-foreground">{episode.episodeId}</code>
            </span>
          </SelectItem>
        ))}
        {typed === null ? null : (
          <SelectItem value={typed}>
            <span className="flex flex-col">
              <span>Typed by hand</span>
              <code className="font-mono text-xs text-muted-foreground">{typed}</code>
            </span>
          </SelectItem>
        )}
      </EpisodeSelect>
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="group -ml-2.5">
            <ChevronRightIcon aria-hidden="true" className="group-data-[state=open]:rotate-90" />
            Type an episode path
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="pt-2">
          <IdEntry
            label="episodeId"
            description={`An episodeId is the directory path of a folder, such as ${episodesPath}/episode-1. The launcher checks it against the EHR's directory; an EHR without one takes any id of up to 256 printable ASCII characters.`}
            buttonLabel="Use episode"
            parse={(text) => {
              const parsed = episodeIdSchema.safeParse(text);
              return parsed.success
                ? ok(parsed.data)
                : err(
                    "Type an episodeId of 1 to 256 printable ASCII characters, such as a folder path.",
                  );
            }}
            check={checkTyped}
            onAccept={(episodeId) => onChange({ kind: "episode", episodeId })}
          />
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
}

/**
 * Picks the episode of a launch: no episode, ask during the launch, a sub-folder of the episodes
 * folder in the EHR's directory, or an `episodeId` typed by hand. An episode belongs to one EHR,
 * so the episodes are offered only while exactly one EHR is picked.
 */
export function EpisodePicker({ ehrId, value, onChange }: EpisodePickerProps) {
  if (ehrId === undefined) {
    return (
      <EpisodeSelect
        value={value.kind === "episode" ? { kind: "none" } : value}
        onChange={onChange}
        description="Pick exactly one EHR to choose its episode."
      />
    );
  }
  return (
    <Suspense fallback={<Skeleton className="h-9 w-full" />}>
      <EpisodePickerBody ehrId={ehrId} value={value} onChange={onChange} />
    </Suspense>
  );
}
