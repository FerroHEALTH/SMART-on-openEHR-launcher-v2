// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { renderToStaticMarkup } from "react-dom/server";
import { StepPage } from "../../../components/authorize-steps/step-page";
import type { StepView } from "../../../components/authorize-steps/view";
import appCss from "../../../styles/app.css?url";
import { getBuildInfo } from "../../build-info/runtime";

/**
 * Renders a step page as a whole document; React escapes every value, so an echoed request value
 * or a fixture label renders as text, never as HTML.
 */
export function renderStepPage(view: StepView): string {
  return `<!DOCTYPE html>${renderToStaticMarkup(
    <StepPage view={view} stylesheet={appCss} buildInfo={getBuildInfo()} />,
  )}`;
}
