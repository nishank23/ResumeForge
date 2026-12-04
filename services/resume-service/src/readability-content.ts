import type { EditorDocument } from "@resume-forge/shared-types";
import {
  formatDates,
  richParagraphs,
  visibleSections,
} from "./resume-render-model.js";

export interface ReadabilityBlock {
  text: string;
  label: string;
  sectionId?: string;
  group: number;
}
/** Expected visible saved content, independently of PDF drawing/extraction.
 * Metadata within one row may be read in either order; prose groups retain order.
 * This is an owner-only local projection. It is never an AI input.
 */
export function readabilityContent(doc: EditorDocument): ReadabilityBlock[] {
  const result: ReadabilityBlock[] = [];
  let group = 0;
  function add(texts: string[], label: string, sectionId?: string) {
    for (const text of texts)
      if (text.trim()) result.push({ text, label, sectionId, group });
    group++;
  }
  const header = doc.header;
  add(
    [
      [header.firstName, header.lastName].filter(Boolean).join(" "),
      header.headline,
      doc.sampleContact.phone,
      doc.sampleContact.email,
      [header.city, header.state, header.country].filter(Boolean).join(", "),
      ...(header.links ?? [])
        .filter((link) => link.url)
        .map((link) => link.label || link.url),
    ],
    "Name and contact details",
  );
  for (const { section, entries, groups, languages } of visibleSections(doc)) {
    const summary = richParagraphs(section.summary);
    add([section.label], section.label, section.id);
    for (const paragraph of summary)
      add([paragraph], section.label, section.id);
    for (const entry of entries) {
      add(
        [
          entry.title,
          entry.employmentType,
          entry.fieldOfStudy,
          formatDates(entry.dates),
          entry.subtitle,
          [entry.locationType, entry.location].filter(Boolean).join(" · "),
          entry.grade,
        ],
        section.label,
        section.id,
      );
      for (const paragraph of richParagraphs(entry.description))
        add([paragraph], section.label, section.id);
      for (const bullet of entry.bullets.filter(
        (item) => !item.hidden && item.text,
      ))
        add([bullet.text], section.label, section.id);
      if (entry.technologies)
        add([entry.technologies], section.label, section.id);
      for (const link of entry.links.filter((item) => item.url))
        add([link.label || link.url], section.label, section.id);
    }
    for (const item of groups)
      add(
        [item.label, ...item.items.map((tag) => tag.text)],
        section.label,
        section.id,
      );
    if (languages.length)
      add(
        languages.flatMap((item) => [item.text, item.proficiency]),
        section.label,
        section.id,
      );
  }
  if (
    result.length > 1200 ||
    result.reduce((n, item) => n + item.text.length, 0) > 200000
  )
    throw new Error("Readability content exceeds bounds.");
  return result;
}
