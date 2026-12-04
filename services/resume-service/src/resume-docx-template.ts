import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  LevelFormat,
  LineRuleType,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
  type IRunOptions,
  type ParagraphChild,
} from "docx";
import {
  editorDocumentSchema,
  type EditorDocument,
  type RichDocument,
} from "@resume-forge/shared-types";
import { formatDates, visibleSections } from "./resume-render-model.js";

type Role = keyof NonNullable<EditorDocument["appearance"]>["typography"];
type RichBlock = RichDocument["content"][number];

const A4 = { width: 11906, height: 16838 };
const defaults: NonNullable<EditorDocument["appearance"]> = {
  top: 28,
  right: 28,
  bottom: 28,
  left: 28,
  sectionGap: 12,
  itemGap: 6,
  typography: {
    section: { font: "Georgia", size: 14, lineHeight: 1.2, color: "#222222" },
    heading: { font: "Georgia", size: 13, lineHeight: 1.2, color: "#222222" },
    subheading: {
      font: "Georgia",
      size: 13,
      lineHeight: 1.2,
      color: "#222222",
    },
    body: { font: "Georgia", size: 13, lineHeight: 1.2, color: "#222222" },
  },
};
// Editor sizes are CSS px; Word uses twips (1/20 pt) and half-points.
const twips = (px: number) => Math.round(px * 0.75 * 20);
const halfPoints = (px: number) => Math.round(px * 0.75 * 2);
// XML cannot carry control characters, lone surrogates or U+FFFE/U+FFFF; tab and
// line breaks stay. Accents, CJK and emoji pass through unchanged.
const xmlSafe = (value: string) =>
  value.replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, (c) =>
    "\t\n\r".includes(c) ? c : "",
  );

/** Pure, contact-bearing OWNER template; mirrors the PDF layout from the same saved document. */
export async function renderResumeDocx(input: unknown): Promise<Buffer> {
  const draft = editorDocumentSchema.parse(input);
  const a = draft.appearance ?? defaults;
  const contentWidth = A4.width - twips(a.left) - twips(a.right);
  let characters = 0;
  function run(value: string, role: Role, options: IRunOptions = {}) {
    const style = a.typography[role];
    const text = xmlSafe(value);
    characters += text.length;
    return new TextRun({
      ...options,
      text,
      font: style.font === "Times" ? "Times New Roman" : style.font,
      size: options.size ?? halfPoints(style.size),
      color: /^#[0-9a-f]{6}$/i.test(style.color)
        ? style.color.slice(1)
        : "222222",
    });
  }
  function link(l: { label: string; url: string }, role: Role, size?: number) {
    // Schema restricts schemes; a DOCX hyperlink is a relationship, never a fetch.
    return new ExternalHyperlink({
      link: l.url,
      children: [run(l.label || l.url, role, { size })],
    });
  }
  const spacing = (
    role: Role,
    extra: { before?: number; after?: number } = {},
  ) => ({
    ...extra,
    line: Math.round(240 * a.typography[role].lineHeight),
    lineRule: LineRuleType.AUTO,
  });
  type ParagraphOptions = Exclude<
    ConstructorParameters<typeof Paragraph>[0],
    string
  >;
  const paragraph = (
    children: ParagraphChild[],
    options: ParagraphOptions = {},
  ) => new Paragraph({ ...options, children });
  /** Lists keep their nesting; only an item's first paragraph carries its bullet. */
  function rich(
    blocks: RichDocument["content"],
    depth = 0,
    bullet?: number,
  ): Paragraph[] {
    return blocks.flatMap((block: RichBlock): Paragraph[] => {
      if (block.type === "bulletList")
        return block.content.flatMap((item) =>
          item.content.flatMap((child, index) =>
            child.type === "bulletList"
              ? rich([child], depth + 1)
              : rich([child], depth, index === 0 ? depth : undefined),
          ),
        );
      const nodes = block.content ?? [];
      if (!nodes.some((node) => node.type !== "hardBreak" && node.text.trim()))
        return [];
      return [
        paragraph(
          nodes.map((node) =>
            node.type === "hardBreak"
              ? new TextRun({ break: 1 })
              : run(node.text, "body", {
                  bold: node.marks?.some((m) => m.type === "bold"),
                  italics: node.marks?.some((m) => m.type === "italic"),
                }),
          ),
          {
            spacing: spacing("body"),
            ...(bullet === undefined
              ? {}
              : {
                  numbering: {
                    reference: "resume-bullets",
                    level: Math.min(bullet, 8),
                  },
                }),
          },
        ),
      ];
    });
  }
  const separator = () => run("  |  ", "body", { size: halfPoints(11) });
  const name = [draft.header.firstName, draft.header.lastName]
    .filter(Boolean)
    .join(" ");
  const location = [draft.header.city, draft.header.state, draft.header.country]
    .filter(Boolean)
    .join(", ");
  const contact: ParagraphChild[] = [
    draft.sampleContact.phone,
    draft.sampleContact.email,
    location,
  ]
    .filter(Boolean)
    .flatMap((value, index) => [
      ...(index ? [separator()] : []),
      run(value, "body", { size: halfPoints(11) }),
    ]);
  for (const l of (draft.header.links ?? []).filter((l) => l.url)) {
    if (contact.length) contact.push(separator());
    contact.push(link(l, "body", halfPoints(11)));
  }
  const children: Paragraph[] = [
    ...(name
      ? [
          paragraph([run(name, "body", { size: halfPoints(28) })], {
            alignment: AlignmentType.CENTER,
            spacing: spacing("body"),
          }),
        ]
      : []),
    ...(draft.header.headline
      ? [
          paragraph(
            [
              run(draft.header.headline, "body", {
                size: halfPoints(13),
                italics: true,
              }),
            ],
            { alignment: AlignmentType.CENTER, spacing: spacing("body") },
          ),
        ]
      : []),
    ...(contact.length
      ? [
          paragraph(contact, {
            alignment: AlignmentType.CENTER,
            spacing: spacing("body", { before: twips(6) }),
          }),
        ]
      : []),
  ];
  const rightTab = [{ type: TabStopType.RIGHT, position: contentWidth }];
  for (const { section, entries, groups, languages } of visibleSections(
    draft,
  )) {
    children.push(
      paragraph(
        [run(section.label.toLocaleUpperCase(), "section", { bold: true })],
        {
          keepNext: true,
          spacing: spacing("section", {
            before: twips(a.sectionGap),
            after: twips(6),
          }),
          border: {
            bottom: {
              style: BorderStyle.SINGLE,
              size: 4,
              color: "222222",
              space: 1,
            },
          },
        },
      ),
      ...rich(section.summary.content),
    );
    entries.forEach((e, index) => {
      const dates = formatDates(e.dates);
      const detail = [e.employmentType, e.fieldOfStudy]
        .filter(Boolean)
        .map((v) => ` | ${v}`)
        .join("");
      children.push(
        paragraph(
          [
            run(e.title, "heading", { bold: true }),
            ...(detail ? [run(detail, "heading")] : []),
            ...(dates ? [run(`\t${dates}`, "body")] : []),
          ],
          {
            keepNext: true,
            keepLines: true,
            tabStops: rightTab,
            spacing: spacing("heading", {
              before: index ? twips(a.itemGap) : 0,
              after: twips(2),
            }),
          },
        ),
      );
      const place = [e.locationType, e.location].filter(Boolean).join(" · ");
      if (e.subtitle || place)
        children.push(
          paragraph(
            [
              run(e.subtitle, "subheading", { italics: true }),
              ...(place
                ? [run(`\t${place}`, "subheading", { italics: true })]
                : []),
            ],
            {
              keepNext: true,
              tabStops: rightTab,
              spacing: spacing("subheading", { after: twips(2) }),
            },
          ),
        );
      if (e.grade)
        children.push(
          paragraph([run(e.grade, "body")], { spacing: spacing("body") }),
        );
      children.push(...rich(e.description.content));
      for (const bullet of e.bullets.filter((b) => !b.hidden && b.text))
        children.push(
          paragraph([run(bullet.text, "body")], {
            spacing: spacing("body"),
            numbering: { reference: "resume-bullets", level: 0 },
          }),
        );
      if (e.technologies)
        children.push(
          paragraph(
            [
              run("Technologies / tools used: ", "body", {
                bold: true,
                italics: true,
              }),
              run(e.technologies, "body", { italics: true }),
            ],
            { spacing: spacing("body") },
          ),
        );
      for (const l of e.links.filter((l) => l.url))
        children.push(
          paragraph([link(l, "body")], { spacing: spacing("body") }),
        );
    });
    for (const group of groups)
      children.push(
        paragraph(
          [
            run(`${group.label}: `, "body", { bold: true }),
            run(group.items.map((item) => item.text).join(", "), "body"),
          ],
          { spacing: spacing("body") },
        ),
      );
    if (languages.length)
      children.push(
        paragraph(
          [
            run("Languages: ", "body", { bold: true }),
            run(
              languages
                .map((l) => [l.text, l.proficiency].filter(Boolean).join(" - "))
                .join(", "),
              "body",
            ),
          ],
          { spacing: spacing("body") },
        ),
      );
  }
  if (characters > 200_000) throw new Error("export_too_large");
  const bodyFont = a.typography.body.font;
  const document = new Document({
    // No author or personal metadata; the file name and body carry the owner's content.
    title: "Resume",
    creator: "resume-forge",
    styles: {
      default: {
        document: {
          run: {
            font: bodyFont === "Times" ? "Times New Roman" : bodyFont,
            size: halfPoints(a.typography.body.size),
          },
        },
      },
    },
    numbering: {
      config: [
        {
          reference: "resume-bullets",
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: LevelFormat.BULLET,
            text: "•",
            alignment: AlignmentType.LEFT,
            style: {
              paragraph: {
                indent: { left: twips(12) * (level + 1), hanging: twips(12) },
              },
            },
          })),
        },
      ],
    },
    sections: [
      {
        properties: {
          page: {
            size: A4,
            margin: {
              top: twips(a.top),
              right: twips(a.right),
              bottom: twips(a.bottom),
              left: twips(a.left),
            },
          },
        },
        children,
      },
    ],
  });
  const buffer = await Packer.toBuffer(document);
  if (buffer.length > 15 * 1024 * 1024) throw new Error("export_too_large");
  return buffer;
}
