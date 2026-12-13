// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { RotateCwIcon } from "lucide-react";
import { CdrProblemAlert } from "@/components/pickers/cdr-problem-alert";
import { Button } from "@/components/ui/button";
import { FieldDescription, FieldError, FieldLegend, FieldSet } from "@/components/ui/field";
import type { EpisodeListResult, PickerEpisode } from "@/lib/pickers/types";
import { ChoiceCard, StepForm } from "./step-controls";
import { TypedIdForm } from "./typed-id-form";
import { type EpisodePickerView, selfHref } from "./view";

// The values the server reads (src/server/authorize/steps/pickers.ts): "none", or "path:" and
// the episode's folder path.
const NO_EPISODE = "none";
const ITEM_PREFIX = "path:";
const ERROR_ID = "episode-error";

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

function episodeDetail(episode: PickerEpisode) {
  return (
    <>
      <code className="font-mono">{episode.episodeId}</code>
      {episode.period === null
        ? null
        : ` · from ${episode.period.start}${episode.period.end === null ? "" : ` to ${episode.period.end}`}`}
    </>
  );
}

/**
 * The in-flow episode choice (SMART on openEHR, "Experimental: Episode Context"): "No episode",
 * then the episodes of the EHR in context, and an episode path typed by hand, each checked by
 * the server against the EHR's directory.
 */
export function EpisodeStep({ view }: Readonly<{ view: EpisodePickerView }>) {
  const { list, problem } = view;
  const listProblem = problem?.typed === true ? undefined : problem;
  const episodes = list?.ok === true ? list.episodes : [];
  const picked = listProblem?.entered;
  const describedBy = listProblem === undefined ? "episode-help" : `episode-help ${ERROR_ID}`;
  return (
    <div className="flex flex-col gap-5">
      {list?.ok === false ? (
        <div className="flex flex-col gap-2">
          <CdrProblemAlert title="The episodes could not be read" problem={list.problem} />
          <div>
            <Button asChild variant="outline" size="sm">
              <a href={selfHref(view.self)}>
                <RotateCwIcon aria-hidden="true" />
                Try again
              </a>
            </Button>
          </div>
        </div>
      ) : null}
      <StepForm action={view.action} token={view.token} className="flex flex-col gap-4">
        <FieldSet data-invalid={listProblem === undefined ? undefined : true}>
          <FieldLegend variant="label">Episode</FieldLegend>
          <FieldDescription id="episode-help">
            {view.ehr === undefined
              ? "No EHR is in context, so no episode can be chosen."
              : list?.ok === true
                ? describeList(list)
                : "Choose No episode, or type the episode's path in the episodeId field."}
          </FieldDescription>
          <div className="flex flex-col gap-2">
            <ChoiceCard
              id="episode-none"
              name="episode"
              value={NO_EPISODE}
              label="No episode"
              detail="The app gets no episodeId."
              checked={picked === NO_EPISODE}
              describedBy={describedBy}
            />
            {episodes.map((episode, index) => (
              <ChoiceCard
                key={episode.episodeId}
                id={`episode-${index}`}
                name="episode"
                value={`${ITEM_PREFIX}${episode.episodeId}`}
                label={episode.label ?? episode.folderName}
                detail={episodeDetail(episode)}
                checked={
                  picked === episode.episodeId || picked === `${ITEM_PREFIX}${episode.episodeId}`
                }
                describedBy={describedBy}
              />
            ))}
          </div>
          {listProblem === undefined ? null : (
            <FieldError id={ERROR_ID}>{listProblem.message}</FieldError>
          )}
        </FieldSet>
        <div>
          <Button type="submit">Continue</Button>
        </div>
      </StepForm>
      {view.ehr === undefined ? null : (
        <TypedIdForm
          action={view.action}
          token={view.token}
          name="episodeId"
          summary="Type an episode path"
          label="episodeId"
          help="An episodeId is the directory path of a folder, such as episodes/episode-1. The launcher checks it against the EHR's directory; an EHR without one takes any id of up to 256 printable ASCII characters."
          button="Use this episode"
          problem={problem?.typed === true ? problem : undefined}
        />
      )}
    </div>
  );
}
