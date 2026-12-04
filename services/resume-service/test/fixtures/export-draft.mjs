import { loadResumeApi } from "../../../../apps/resume-mfe/test/resume-api-loader.mjs";
/** Synthetic saved resume shared by the PDF and DOCX export tests; never real CV data. */
const { blankResume, fromResumeContent } = await loadResumeApi();
export function exportDraft() {
  const d = blankResume("Zoë García");
  d.header.headline = "Engineer | Data systems";
  d.header.links = [
    { id: "site", label: "Website", url: "https://example.invalid/portfolio" },
  ];
  d.sampleContact = {
    email: "synthetic@example.invalid",
    phone: "+1 555 0100",
  };
  d.sections[0].summary = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "Supported summary fact.",
            marks: [{ type: "bold" }],
          },
        ],
      },
    ],
  };
  const imported = fromResumeContent({
    sections: [
      {
        id: "work",
        kind: "experience",
        label: "Experience",
        entries: [
          {
            id: "job",
            title: "Engineer",
            subtitle: "Synthetic Company",
            startDate: "2024-02",
            endDate: "2026-04",
            technologies: "TypeScript, PostgreSQL",
            bullets: [
              {
                id: "visible",
                text: "Improved supported workflow by 20%.",
                hidden: false,
              },
              { id: "hidden", text: "HIDDEN BULLET", hidden: true },
            ],
          },
        ],
      },
    ],
  });
  d.sections[1].entries = imported.sections[0].entries;
  d.sections[3].hidden = true;
  d.sections[3].summary = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "HIDDEN SECTION" }],
      },
    ],
  };
  d.sections[4].languages = [
    { id: "spanish", text: "Spanish", proficiency: "Native", hidden: false },
    { id: "secret", text: "HIDDEN LANGUAGE", proficiency: "", hidden: true },
  ];
  return d;
}
