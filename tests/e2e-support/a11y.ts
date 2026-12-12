// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect } from "./hydration";

/** WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Runs the axe scan with the WCAG 2.2 A and AA tags and expects no violation. */
export async function expectNoAxeViolations(page: Page): Promise<void> {
  // A dialog or toast fades in; axe judges contrast once the animations that end have ended,
  // waiting at most 2 s so a page that never settles still gets its scan.
  await page.evaluate(() => {
    const ending = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState === "running" &&
          animation.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY,
      )
      // A cancelled animation rejects `finished` with an AbortError; it has ended all the same.
      .map((animation) => animation.finished.catch(() => undefined));
    return Promise.race([
      Promise.all(ending),
      new Promise((resolve) => setTimeout(resolve, 2_000)),
    ]);
  });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Presses `key` until `target` has the focus, as a keyboard user would. */
export async function pressTo(page: Page, target: Locator, key = "Tab", limit = 80) {
  for (let step = 0; step < limit; step += 1) {
    if (await target.evaluate((element) => element === element.ownerDocument.activeElement)) {
      return;
    }
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}

/**
 * Applies the text spacing of WCAG 2.2 SC 1.4.12 (line height 1.5, paragraph spacing 2, letter
 * spacing 0.12 and word spacing 0.16 times the font size) and returns every element whose text
 * no longer fits: clipped by `overflow: hidden` or `clip`, or spilling out of a fixed height.
 *
 * The page's own Content-Security-Policy may refuse the style element, so a spec that calls this
 * on a protocol page runs with `bypassCSP`.
 */
export async function textSpacingProblems(page: Page): Promise<string[]> {
  await page.addStyleTag({
    content: `*, ::before, ::after {
      line-height: 1.5 !important;
      letter-spacing: 0.12em !important;
      word-spacing: 0.16em !important;
    }
    p { margin-bottom: 2em !important; }`,
  });
  return page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const clips = (value: string) => value === "hidden" || value === "clip";
    const describe = (element: HTMLElement) =>
      `<${element.tagName.toLowerCase()}> "${(element.textContent ?? "").trim().slice(0, 60)}"`;
    const problems: string[] = [];
    for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
      const box = element.getBoundingClientRect();
      // A visually hidden element (sr-only) is 1 px by design and read by assistive technology.
      if (box.width <= 1 || box.height <= 1) continue;
      const style = getComputedStyle(element);
      if (style.visibility === "hidden" || (element.textContent ?? "").trim() === "") continue;
      const overX = element.scrollWidth > element.clientWidth + 1;
      const overY = element.scrollHeight > element.clientHeight + 1;
      if ((clips(style.overflowX) && overX) || (clips(style.overflowY) && overY)) {
        problems.push(`clipped: ${describe(element)}`);
        continue;
      }
      // Text that leaves its box on top or bottom overlaps what is next to it; the range measures
      // the text itself, so an invisible decoration outside the box does not count.
      const text = [...element.childNodes].filter(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
      );
      const [first] = text;
      const last = text.at(-1);
      if (first === undefined || last === undefined) continue;
      if (style.overflowY !== "visible" || element.clientHeight === 0) continue;
      const range = document.createRange();
      range.setStartBefore(first);
      range.setEndAfter(last);
      const lines = range.getBoundingClientRect();
      if (lines.top < box.top - 1 || lines.bottom > box.bottom + 1) {
        problems.push(`spills out of its height: ${describe(element)}`);
      }
    }
    return problems;
  });
}

/**
 * Tabs through every stop of the page from its start and returns each focused control that a
 * sticky or fixed element overlaps, so the check holds the stricter reading of WCAG 2.2 SC 2.4.11:
 * no part of the control under the element. A stop inside a frame ends the walk.
 */
export async function obscuredFocusStops(page: Page, limit = 400): Promise<string[]> {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    window.scrollTo(0, 0);
  });
  const problems: string[] = [];
  let first: string | undefined;
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || focused === document.body) return { end: true };
      if (focused instanceof HTMLIFrameElement) return { end: true };
      const describe = (element: Element) =>
        `<${element.tagName.toLowerCase()}> "${(element.getAttribute("aria-label") ?? element.textContent ?? "").trim().slice(0, 50)}"`;
      const box = focused.getBoundingClientRect();
      const covering = [...document.body.querySelectorAll("*")].filter((element) => {
        const position = getComputedStyle(element).position;
        if ((position !== "sticky" && position !== "fixed") || element.contains(focused)) {
          return false;
        }
        const other = element.getBoundingClientRect();
        const width = Math.min(other.right, box.right) - Math.max(other.left, box.left);
        const height = Math.min(other.bottom, box.bottom) - Math.max(other.top, box.top);
        return width > 0 && height > 0;
      });
      const id = `${describe(focused)}@${Math.round(box.top + window.scrollY)}`;
      return {
        end: false,
        id,
        covered: covering.map((element) => `${id} under ${describe(element)}`),
      };
    });
    if (stop.end === true) break;
    if (stop.id === first) break;
    first ??= stop.id;
    problems.push(...(stop.covered ?? []));
  }
  return problems;
}
