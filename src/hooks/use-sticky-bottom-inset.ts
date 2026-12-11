// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type RefObject, useEffect } from "react";

/** The custom property `html`'s `scroll-padding-bottom` reads (src/styles/app.css). */
const INSET_PROPERTY = "--sticky-bottom-inset";

/**
 * Keeps the page's bottom scroll padding as tall as an element that sticks to the bottom of the
 * viewport, so the browser scrolls a focused control clear of it (WCAG 2.2 SC 2.4.11).
 *
 * The inset follows the element's height and drops to zero while the element does not stick, as
 * under the breakpoint where it flows with the page.
 */
export function useStickyBottomInset(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const root = document.documentElement;
    const update = () => {
      const sticks = getComputedStyle(element).position === "sticky";
      const height = sticks ? Math.ceil(element.getBoundingClientRect().height) : 0;
      root.style.setProperty(INSET_PROPERTY, `${height}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      root.style.removeProperty(INSET_PROPERTY);
    };
  }, [ref]);
}
