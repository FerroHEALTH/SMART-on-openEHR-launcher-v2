// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { CircleAlertIcon } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { FlowDocument } from "../../components/authorize-steps/flow-document";
import { Card, CardContent, CardHeader } from "../../components/ui/card";
import appCss from "../../styles/app.css?url";
import { getBuildInfo } from "../build-info/runtime";

/** What a launcher page of the authorize flow says. */
export interface FlowPageContent {
  readonly title: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
}

function FlowPage({ title, heading, paragraphs }: FlowPageContent) {
  return (
    <FlowDocument title={title} stylesheet={appCss} buildInfo={getBuildInfo()}>
      <Card>
        <CardHeader>
          <h1 className="flex gap-2 font-heading text-xl font-semibold tracking-tight">
            <CircleAlertIcon aria-hidden="true" className="mt-1 size-5 shrink-0" />
            {heading}
          </h1>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {paragraphs.map((text) => (
            <p key={text} className="wrap-anywhere">
              {text}
            </p>
          ))}
          <p className="text-muted-foreground">
            This is the SMART on openEHR launcher, a test sandbox with synthetic demo data only. Its
            tokens are signed with sandbox keys. Never use it against a production system or with
            real patient data.
          </p>
        </CardContent>
      </Card>
    </FlowDocument>
  );
}

/**
 * Renders a static page of the authorize flow with the launcher's frame and footer; React escapes
 * every value, so an echoed request value renders as text, never as HTML.
 */
export function renderFlowPage(content: FlowPageContent): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(<FlowPage {...content} />)}`;
}
