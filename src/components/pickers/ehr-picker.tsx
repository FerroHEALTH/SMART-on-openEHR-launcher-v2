// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { InfoIcon, RotateCwIcon, SearchIcon, SearchXIcon, UsersIcon } from "lucide-react";
import { Suspense, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { type EhrId, ehrIdSchema } from "@/lib/launch/ids";
import { type EhrDiscovery, formatPersonName, type PickerEhr } from "@/lib/pickers/types";
import { err, ok } from "@/lib/result";
import { pickerQueries } from "@/server/pickers/queries";
import { CdrProblemAlert } from "./cdr-problem-alert";
import { EhrTable } from "./ehr-table";
import { IdEntry } from "./id-entry";
import { PickerSkeleton } from "./picker-skeleton";

/** The props of {@link EhrPicker}: a controlled list of picked `ehr_id`s. */
export interface EhrPickerProps {
  /** The picked EHRs, in the order they were picked. */
  readonly value: readonly EhrId[];
  /** Receives the whole new list after each pick, removal or typed id. */
  readonly onChange: (next: EhrId[]) => void;
}

function matches(ehr: PickerEhr, needle: string): boolean {
  const haystack = [
    ehr.ehrId,
    ehr.display === null ? "" : formatPersonName(ehr.display.name),
    ehr.display?.note ?? "",
  ];
  return haystack.some((text) => text.toLowerCase().includes(needle));
}

function DiscoveryNote({ discovery }: Readonly<{ discovery: EhrDiscovery }>) {
  const titleId = useId();
  if (discovery.mode === "fixture") {
    return null;
  }
  const { outcome } = discovery;
  if (!outcome.ok) {
    return (
      <CdrProblemAlert
        title="AQL discovery failed; the list shows the fixture's EHRs only"
        problem={outcome.problem}
      />
    );
  }
  return (
    <Alert role="note" aria-labelledby={titleId}>
      <InfoIcon aria-hidden="true" />
      <AlertTitle id={titleId}>The list includes EHRs found by an AQL population query</AlertTitle>
      <AlertDescription>
        A population query leaves out every EHR that is not queryable, so such an EHR shows only
        when the fixture names it or you type its ehr_id.
        {outcome.truncated
          ? ` The query found more than ${outcome.found} EHRs; the list shows the first ${outcome.found}.`
          : null}
      </AlertDescription>
    </Alert>
  );
}

function EhrPickerBody({ value, onChange }: EhrPickerProps) {
  const queryClient = useQueryClient();
  const list = useSuspenseQuery(pickerQueries.ehrList());
  const [search, setSearch] = useState("");
  const searchId = useId();

  if (!list.data.ok) {
    return (
      <CdrProblemAlert
        title="The EHR list could not be read"
        problem={list.data.problem}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    );
  }
  const { ehrs, discovery } = list.data;
  const selected = new Set<string>(value);
  const listed = new Set<string>(ehrs.map((ehr) => ehr.ehrId));
  const typed = value.filter((ehrId) => !listed.has(ehrId));
  const needle = search.trim().toLowerCase();
  const shown = needle === "" ? ehrs : ehrs.filter((ehr) => matches(ehr, needle));

  function toggle(ehrId: EhrId, on: boolean) {
    onChange(
      on ? [...value.filter((id) => id !== ehrId), ehrId] : value.filter((id) => id !== ehrId),
    );
  }

  async function checkTyped(ehrId: EhrId): Promise<string | null> {
    if (selected.has(ehrId)) {
      return `The EHR ${ehrId} is already picked.`;
    }
    const result = await queryClient.fetchQuery(pickerQueries.ehrCheck(ehrId));
    return result.ok ? null : result.problem.message;
  }

  return (
    <div className="flex flex-col gap-4" aria-busy={list.isFetching}>
      <DiscoveryNote discovery={discovery} />
      <Field>
        <FieldLabel htmlFor={searchId}>Search EHRs by name or ehr_id</FieldLabel>
        <InputGroup>
          <InputGroupInput
            id={searchId}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            autoComplete="off"
          />
          <InputGroupAddon>
            <SearchIcon aria-hidden="true" />
          </InputGroupAddon>
        </InputGroup>
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-sm text-muted-foreground">
          Showing {shown.length} of {ehrs.length} EHRs. {value.length} picked.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void list.refetch()}
          disabled={list.isFetching}
        >
          {list.isFetching ? <Spinner aria-hidden="true" /> : <RotateCwIcon aria-hidden="true" />}
          Reload from the CDR
        </Button>
      </div>
      {ehrs.length === 0 && typed.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UsersIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>The CDR holds no EHRs to offer</EmptyTitle>
            <EmptyDescription>
              The fixture names no EHR and AQL discovery found none. Type an ehr_id below.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : shown.length === 0 && typed.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <SearchXIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No EHR matches “{search.trim()}”</EmptyTitle>
            <EmptyDescription>Search by a part of the name or of the ehr_id.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <EhrTable rows={shown} typed={typed} selected={selected} onToggle={toggle} />
      )}
      <IdEntry
        label="Add an EHR by its ehr_id"
        description="The launcher reads the EHR from the CDR before it adds it. An ehr_id is a UUID, such as 7d44b88c-4199-4bad-97dc-d78268e01398."
        buttonLabel="Add EHR"
        parse={(text) => {
          const parsed = ehrIdSchema.safeParse(text);
          return parsed.success
            ? ok(parsed.data)
            : err("Type an ehr_id in the 8-4-4-4-12 hex form of a UUID.");
        }}
        check={checkTyped}
        onAccept={(ehrId) => onChange([...value, ehrId])}
      />
    </div>
  );
}

/**
 * Picks one or several EHRs of the configured CDR: a searchable table of the fixture's EHRs and
 * the EHRs AQL discovery finds, each with its status on the CDR, plus an `ehr_id` typed by hand.
 *
 * It reads the EHR list through the Query cache; a route that shows it warms
 * `pickerQueries.ehrList()` in its loader.
 */
export function EhrPicker(props: EhrPickerProps) {
  return (
    <Suspense fallback={<PickerSkeleton label="Loading the EHRs" rows={4} />}>
      <EhrPickerBody {...props} />
    </Suspense>
  );
}
