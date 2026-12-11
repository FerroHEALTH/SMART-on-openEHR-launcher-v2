// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** The fields of a hast node the plugin reads and writes. */
interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/**
 * Returns a rehype plugin that puts every Markdown table in the tab order.
 *
 * Starlight scrolls a wide table sideways inside its own box, and a keyboard user can scroll
 * it only once it can take focus (WCAG 2.1.1; axe rule `scrollable-region-focusable`).
 */
export function rehypeFocusableTables() {
  const visit = (node: HastNode): void => {
    if (node.type === "element" && node.tagName === "table") {
      node.properties = { ...node.properties, tabIndex: 0 };
    }
    for (const child of node.children ?? []) visit(child);
  };
  return (tree: HastNode) => visit(tree);
}
