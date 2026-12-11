// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useStore } from "@tanstack/react-form";
import { FieldErrors, fieldControlId, useFieldWiring } from "@/components/form/field-parts";
import { useFieldContext } from "@/components/form/form-context";
import { EhrField, EpisodePicker, PractitionerCombobox } from "@/components/pickers";
import { splitList } from "@/lib/launch/form-request";
import {
  type EhrId,
  ehrIdSchema,
  episodeIdSchema,
  type PractitionerId,
  practitionerIdSchema,
} from "@/lib/launch/ids";
import type { EpisodeMode } from "@/lib/launch/options";
import type { EpisodeChoice } from "@/lib/pickers/types";

/** Returns the ids of a list field that parse; the field's own check reports the rest. */
function parsedIds<T>(text: string, parse: (id: string) => T | undefined): T[] {
  return splitList(text).flatMap((id) => {
    const parsed = parse(id);
    return parsed === undefined ? [] : [parsed];
  });
}

const parseEhrId = (id: string): EhrId | undefined => {
  const parsed = ehrIdSchema.safeParse(id);
  return parsed.success ? parsed.data : undefined;
};

const parsePractitionerId = (id: string): PractitionerId | undefined => {
  const parsed = practitionerIdSchema.safeParse(id);
  return parsed.success ? parsed.data : undefined;
};

/** Returns the one EHR an episode can belong to, or `undefined` while zero or several are set. */
export function onlyEhrId(ehrIds: string): EhrId | undefined {
  const ids = parsedIds(ehrIds, parseEhrId);
  return ids.length === 1 && splitList(ehrIds).length === 1 ? ids[0] : undefined;
}

/**
 * The EHR field of the launch form: the EHR picker dialog bound to `ehrIds`, one EHR for an EHR
 * launch and several for the others. `onPicked` runs after a change, so the form can reset the
 * episode of the EHR it no longer opens.
 */
export function EhrPickerField({
  single,
  onPicked,
}: Readonly<{ single: boolean; onPicked: () => void }>) {
  const field = useFieldContext<string>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(false);
  return (
    <div id={fieldControlId(field.name)} className="flex flex-col gap-2">
      <EhrField
        mode={single ? "single" : "multiple"}
        value={parsedIds(value, parseEhrId)}
        onChange={(next) => {
          field.handleChange(next.join(","));
          field.handleBlur();
          onPicked();
        }}
      />
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </div>
  );
}

/** The practitioners of the launch form: the practitioner combobox bound to `practitionerIds`. */
export function PractitionerPickerField() {
  const field = useFieldContext<string>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(false);
  return (
    <div id={fieldControlId(field.name)} className="flex flex-col gap-2">
      <PractitionerCombobox
        value={parsedIds(value, parsePractitionerId)}
        onChange={(next) => {
          field.handleChange(next.join(","));
          field.handleBlur();
        }}
      />
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </div>
  );
}

function choiceOf(episodeId: string, mode: EpisodeMode): EpisodeChoice {
  const parsed = episodeIdSchema.safeParse(episodeId);
  if (parsed.success) return { kind: "episode", episodeId: parsed.data };
  return mode === "none" ? { kind: "none" } : { kind: "ask" };
}

/**
 * The episode of the launch form: the episode select bound to `episodeId`, offering No episode,
 * Ask during the launch and the episodes of the one picked EHR. `mode` and `onModeChange` carry
 * the episode mode, which applies while no episode is chosen.
 */
export function EpisodePickerField({
  ehrId,
  mode,
  onModeChange,
}: Readonly<{
  ehrId: EhrId | undefined;
  mode: EpisodeMode;
  onModeChange: (next: EpisodeMode) => void;
}>) {
  const field = useFieldContext<string>();
  const value = useStore(field.store, (state) => state.value);
  const wiring = useFieldWiring(false);
  return (
    <div id={fieldControlId(field.name)} className="flex flex-col gap-2">
      <EpisodePicker
        ehrId={ehrId}
        value={choiceOf(value, mode)}
        onChange={(next) => {
          // NOTE: no specification governs the modes: our own design (#128); "none" withholds
          // launch/episode at authorize, "ask" shows the episode picker there.
          onModeChange(next.kind === "none" ? "none" : "ask");
          field.handleChange(next.kind === "episode" ? next.episodeId : "");
          field.handleBlur();
        }}
      />
      <FieldErrors id={wiring.errorId} messages={wiring.messages} />
    </div>
  );
}
