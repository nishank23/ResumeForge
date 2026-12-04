import type { EditorDocument, RichDocument } from "@resume-forge/shared-types";

type Section = EditorDocument["sections"][number];
type Entry = Section["entries"][number];

const months = [
  "",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** Display dates shared by every export and its readability projection. */
export function formatDates(d: Entry["dates"]): string {
  const start = [!d.yearOnly && months[Number(d.startMonth)], d.startYear]
    .filter(Boolean)
    .join(" ");
  const end = d.current
    ? "Present"
    : [!d.yearOnly && months[Number(d.endMonth)], d.endYear]
        .filter(Boolean)
        .join(" ");
  return [start, end].filter(Boolean).join(" – ");
}

/** Non-empty paragraphs in reading order; bullet items flatten and hard breaks become "\n". */
export function richParagraphs(doc: RichDocument): string[] {
  const walk = (blocks: RichDocument["content"]): string[] =>
    blocks.flatMap((block): string[] => {
      if (block.type === "bulletList")
        return block.content.flatMap((item) => walk(item.content));
      return [
        (block.content ?? [])
          .map((node) => (node.type === "hardBreak" ? "\n" : node.text))
          .join(""),
      ];
    });
  return walk(doc.content).filter((text) => text.trim());
}

export interface VisibleSection {
  section: Section;
  entries: Entry[];
  groups: Section["groups"];
  languages: Section["languages"];
}

/** Owner-visible content: hidden sections/items and empty rows never reach an export. */
export function visibleSections(doc: EditorDocument): VisibleSection[] {
  return doc.sections
    .filter((section) => !section.hidden)
    .map((section) => ({
      section,
      entries: section.entries.filter(
        (entry) =>
          !entry.hidden &&
          (entry.title ||
            entry.subtitle ||
            entry.employmentType ||
            entry.fieldOfStudy ||
            entry.location ||
            entry.grade ||
            richParagraphs(entry.description).length ||
            entry.technologies ||
            entry.links.some((link) => link.url) ||
            entry.bullets.some((bullet) => !bullet.hidden && bullet.text)),
      ),
      groups: section.groups
        .map((group) => ({
          ...group,
          items: group.items.filter((item) => !item.hidden && item.text),
        }))
        .filter((group) => group.items.length),
      languages: section.languages.filter((item) => !item.hidden && item.text),
    }))
    .filter(
      (visible) =>
        richParagraphs(visible.section.summary).length ||
        visible.entries.length ||
        visible.groups.length ||
        visible.languages.length,
    );
}
