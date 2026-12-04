import { BackgroundColor, Color } from "@tiptap/extension-text-style";
import { themedStyle } from "@/lib/theme-color";

// A run's color and highlight, drawn with the marks dark mode reads
// (lib/theme-color.ts): the shade the color takes on the dark page, and a
// light highlight's mark, which keeps its words dark. The stored color and
// what a paste reads back stay the color itself.
export const DocsColor = Color.extend({
  addGlobalAttributes() {
    return (this.parent?.() ?? []).map((group) => ({
      ...group,
      attributes: {
        ...group.attributes,
        color: {
          ...group.attributes.color,
          renderHTML: (attrs: Record<string, unknown>) => (typeof attrs.color === "string" && attrs.color ? { style: themedStyle(`color: ${attrs.color}`) } : {}),
        },
      },
    }));
  },
});
export const DocsBackgroundColor = BackgroundColor.extend({
  addGlobalAttributes() {
    return (this.parent?.() ?? []).map((group) => ({
      ...group,
      attributes: {
        ...group.attributes,
        backgroundColor: {
          ...group.attributes.backgroundColor,
          renderHTML: (attrs: Record<string, unknown>) =>
            typeof attrs.backgroundColor === "string" && attrs.backgroundColor ? { style: themedStyle(`background-color: ${attrs.backgroundColor}`) } : {},
        },
      },
    }));
  },
});
