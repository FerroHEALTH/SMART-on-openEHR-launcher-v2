// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Starlight's search button shows the word "Search" and its shortcut keys, and its aria-label
// adds nothing the keys say, so the accessible name and the visible label can differ
// (WCAG 2.5.3, Label in Name). The button takes its name from the visible word, and the keys,
// which aria-keyshortcuts already exposes, are hidden from assistive technology.
for (const button of document.querySelectorAll("site-search button[data-open-modal]")) {
  const word = button.querySelector(":scope > span[aria-hidden]");
  const keys = button.querySelector(":scope > kbd");
  if (!word || !keys) continue;
  word.removeAttribute("aria-hidden");
  keys.setAttribute("aria-hidden", "true");
  button.removeAttribute("aria-label");
}
