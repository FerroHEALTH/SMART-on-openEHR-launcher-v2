// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { InfoIcon } from "lucide-react";
import { Suspense, useId } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { type EhrId, type EpisodeId, episodeIdSchema } from "@/lib/launch/ids";
import type { PickerEpisode } from "@/lib/pickers/types";
import { err, ok } from "@/lib/result";
import { pickerQueries } from "@/server/pickers/queries";
import { CdrProblemAlert } from "./cdr-problem-alert";
import { IdEntry } from "./id-entry";
import { PickerSkeleton } from "./picker-skeleton";

// A radio value no episode id can take: episode ids are printable ASCII only.
const NO_EPISODE = "no-episode—";

/** The props of {@link EpisodePicker}: a controlled, optional `episodeId` of one EHR. */
export interface EpisodePickerProps {
  /**
   * The one EHR the episode belongs to, or `undefined` while zero or several EHRs are picked.
   * The caller clears `value` when this changes.
   */
  readonly ehrId: EhrId | undefined;
  /** The picked episode, or `undefined` for none. */
  readonly value: EpisodeId | undefined;
  readonly onChange: (next: EpisodeId | undefined) => void;
}

function describePeriod(episode: PickerEpisode): string | null {
  if (episode.period === null) {
    return null;
  }
  return episode.period.end === null
    ? `From ${episode.period.start}`
    : `${episode.period.start} to ${episode.period.end}`;
}

function EpisodeOption({ episode, baseId }: Readonly<{ episode: PickerEpisode; baseId: string }>) {
  const controlId = `${baseId}-${episode.episodeId}`;
  const period = describePeriod(episode);
  return (
    <Field orientation="horizontal">
      <RadioGroupItem value={episode.episodeId} id={controlId} />
      <FieldContent>
        <FieldLabel htmlFor={controlId}>{episode.label ?? episode.folderName}</FieldLabel>
        <FieldDescription>
          <code className="font-mono break-all">{episode.episodeId}</code>
          {period === null ? null : ` · ${period}`} · {episode.itemCount}{" "}
          {episode.itemCount === 1 ? "composition" : "compositions"}
        </FieldDescription>
      </FieldContent>
    </Field>
  );
}

function EpisodePickerBody({ ehrId, value, onChange }: EpisodePickerProps & { ehrId: EhrId }) {
  const queryClient = useQueryClient();
  const list = useSuspenseQuery(pickerQueries.episodeList(ehrId));
  const baseId = useId();
  const noteId = useId();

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
  const { episodes, directory, episodesPath } = list.data;
  const typed = value !== undefined && !episodes.some((episode) => episode.episodeId === value);

  async function checkTyped(episodeId: EpisodeId): Promise<string | null> {
    const result = await queryClient.fetchQuery(pickerQueries.episodeCheck(ehrId, episodeId));
    return result.ok ? null : result.problem.message;
  }

  return (
    <div className="flex flex-col gap-4" aria-busy={list.isFetching}>
      {directory === "present" ? null : (
        <Alert role="note" aria-labelledby={noteId}>
          <InfoIcon aria-hidden="true" />
          <AlertTitle id={noteId}>
            {directory === "none"
              ? "This EHR has no directory, so it has no episodes"
              : `This EHR's directory has no folder at ${episodesPath}, so it has no episodes`}
          </AlertTitle>
          <AlertDescription>
            {directory === "none"
              ? "You can launch with no episode, or type an opaque episodeId below."
              : "You can launch with no episode, or type the path of another folder below."}
          </AlertDescription>
        </Alert>
      )}
      <RadioGroup
        value={value ?? NO_EPISODE}
        onValueChange={(next) => {
          const parsed = episodeIdSchema.safeParse(next);
          onChange(next === NO_EPISODE || !parsed.success ? undefined : parsed.data);
        }}
        aria-label="Episode"
      >
        <Field orientation="horizontal">
          <RadioGroupItem value={NO_EPISODE} id={`${baseId}-none`} />
          <FieldLabel htmlFor={`${baseId}-none`}>No episode</FieldLabel>
        </Field>
        {episodes.map((episode) => (
          <EpisodeOption key={episode.episodeId} episode={episode} baseId={baseId} />
        ))}
        {typed ? (
          <Field orientation="horizontal">
            <RadioGroupItem value={value} id={`${baseId}-typed`} />
            <FieldContent>
              <FieldLabel htmlFor={`${baseId}-typed`}>Typed by hand</FieldLabel>
              <FieldDescription>
                <code className="font-mono break-all">{value}</code>
              </FieldDescription>
            </FieldContent>
          </Field>
        ) : null}
      </RadioGroup>
      <IdEntry
        label="Use an episodeId typed by hand"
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
        onAccept={onChange}
      />
    </div>
  );
}

/**
 * Picks the episode of a launch: a sub-folder of the episodes folder in the EHR's directory on
 * the CDR, no episode, or an `episodeId` typed by hand. An episode belongs to one EHR, so it is
 * offered only while exactly one EHR is picked.
 */
export function EpisodePicker({ ehrId, value, onChange }: EpisodePickerProps) {
  if (ehrId === undefined) {
    return (
      <FieldSet>
        <FieldLegend variant="label">Episode</FieldLegend>
        <FieldDescription>Pick exactly one EHR to choose one of its episodes.</FieldDescription>
      </FieldSet>
    );
  }
  return (
    <FieldSet>
      <FieldLegend variant="label">Episode</FieldLegend>
      <Suspense fallback={<PickerSkeleton label="Loading the episodes" rows={2} />}>
        <EpisodePickerBody ehrId={ehrId} value={value} onChange={onChange} />
      </Suspense>
    </FieldSet>
  );
}
