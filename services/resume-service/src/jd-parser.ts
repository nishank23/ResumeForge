import { readJdText } from "@resume-forge/resume-core";
import {
  type ParsedJdContentDto,
  parsedJdContentSchema,
} from "./jd-contracts.js";

export { sanitizeJdText } from "@resume-forge/resume-core";

function extractJobTitle(lines: string[], explicitTitle?: string): string {
  if (explicitTitle && explicitTitle.trim()) {
    return explicitTitle.trim().slice(0, 200);
  }

  for (const line of lines) {
    const match =
      line.match(/^(?:Job )?Title:\s*(.+)$/i) ||
      line.match(/^(?:Position|Role):\s*(.+)$/i);
    if (match && match[1]) {
      return match[1].trim().slice(0, 200);
    }
  }

  // Look for common title keywords in first 5 lines
  const titleKeywords =
    /\b(Engineer|Developer|Manager|Architect|Designer|Analyst|Consultant|Director|Lead|Specialist|Scientist|DevOps|Administrator|Coordinator|Officer)\b/i;
  for (let i = 0; i < Math.min(5, lines.length); i++) {
    const rawLine = lines[i];
    if (!rawLine) continue;
    const cleanLine = rawLine.replace(/^#+\s*/, "").trim();
    if (titleKeywords.test(cleanLine) && cleanLine.length <= 100) {
      return cleanLine.slice(0, 200);
    }
  }

  // Fallback to first line if reasonably short, else Target Position
  const firstLine = lines[0];
  if (firstLine && firstLine.length <= 100) {
    return firstLine
      .replace(/^#+\s*/, "")
      .trim()
      .slice(0, 200);
  }

  return "Target Position";
}

function extractCompany(
  lines: string[],
  rawText: string,
  explicitCompany?: string,
): string {
  if (explicitCompany && explicitCompany.trim()) {
    return explicitCompany.trim().slice(0, 200);
  }

  for (const line of lines) {
    const match =
      line.match(/^Company:\s*(.+)$/i) || line.match(/^Organization:\s*(.+)$/i);
    if (match && match[1]) {
      return match[1].trim().slice(0, 200);
    }
  }

  const aboutMatch = rawText.match(
    /About\s+([A-Z][A-Za-z0-9\s&]{2,30}?)(?:,|\.|\n|is\b)/i,
  );
  if (aboutMatch && aboutMatch[1]) {
    return aboutMatch[1].trim().slice(0, 200);
  }

  const joinMatch = rawText.match(
    /(?:join|at|with)\s+([A-Z][A-Za-z0-9&]{2,25})\b/i,
  );
  if (joinMatch && joinMatch[1]) {
    return joinMatch[1].trim().slice(0, 200);
  }

  return "Target Company";
}

function detectExperienceLevel(
  text: string,
  title?: string,
): ParsedJdContentDto["experienceLevel"] {
  if (title) {
    const titleLower = title.toLowerCase();
    if (
      /\b(vp|vice president|chief|head of|c-level|executive)\b/i.test(
        titleLower,
      )
    )
      return "executive";
    if (/\b(principal|staff|lead|tech lead)\b/i.test(titleLower)) return "lead";
    if (/\b(senior|sr\.?)\b/i.test(titleLower)) return "senior";
    if (/\b(mid[- ]level|intermediate)\b/i.test(titleLower)) return "mid";
    if (/\b(junior|jr\.?|entry[- ]level|associate|intern)\b/i.test(titleLower))
      return "entry";
  }

  const lower = text.toLowerCase();
  if (/\b(vp|vice president|chief|head of|c-level|executive)\b/i.test(lower)) {
    return "executive";
  }
  if (
    /\b(principal|staff engineer|staff developer|solutions architect|enterprise architect|tech lead)\b/i.test(
      lower,
    )
  ) {
    return "lead";
  }
  if (/\b(senior|sr\.?|[5-9]\+?\s*years?|10\+\s*years?)\b/i.test(lower)) {
    return "senior";
  }
  if (
    /\b(mid[- ]level|intermediate|3\+\s*years?|4\s*years?|2[-–]5\s*years?)\b/i.test(
      lower,
    )
  ) {
    return "mid";
  }
  if (
    /\b(junior|jr\.?|entry[- ]level|associate|intern|new grad|0[-–]2\s*years?)\b/i.test(
      lower,
    )
  ) {
    return "entry";
  }
  return "unknown";
}

function detectRoleType(text: string): ParsedJdContentDto["roleType"] {
  const lower = text.toLowerCase();
  if (/\b(intern|internship|co-op)\b/i.test(lower)) return "internship";
  if (/\b(contract|contractor|freelance)\b/i.test(lower)) return "contract";
  if (/\b(part[- ]time)\b/i.test(lower)) return "part-time";
  if (/\b(remote|work from home|wfh|anywhere)\b/i.test(lower)) return "remote";
  if (/\b(hybrid)\b/i.test(lower)) return "hybrid";
  if (/\b(full[- ]time|permanent)\b/i.test(lower)) return "full-time";
  return "full-time";
}

function cleanBullets(lines: string[]): string[] {
  return [
    ...new Set(
      lines
        .map((line) => line.replace(/^[-*•–—\d.)\s]+/, "").trim())
        .filter((line) => line.length > 5),
    ),
  ].slice(0, 30);
}

/**
 * Parses raw Job Description text into structured ParsedJdContentDto.
 */
export function parseJdText(
  rawJD: string,
  explicitTitle?: string,
  explicitCompany?: string,
): ParsedJdContentDto {
  const { text: sanitized, lines, sections, keywords } = readJdText(rawJD);
  const jobTitle = extractJobTitle(lines, explicitTitle);
  const company = extractCompany(lines, sanitized, explicitCompany);
  const experienceLevel = detectExperienceLevel(sanitized, jobTitle);
  const roleType = detectRoleType(sanitized);

  const requirements = cleanBullets(
    sections.requirements.length > 0
      ? sections.requirements
      : lines.filter((l) => /^[•*-]\s+/.test(l)),
  );
  const responsibilities = cleanBullets(
    sections.responsibilities.length > 0
      ? sections.responsibilities
      : lines
          .flatMap((l) =>
            l
              .replace(/^(?:common skil[l]?s|common skills)\s*[-:]?\s*/i, "")
              .split(/,(?![^()]*\))/),
          )
          .filter((l) =>
            /\b(will|responsible|lead|build|design|manage|maintain|implement|pipelines?|modeling|modelling|conversion|migration|HR knowledge|knows HR)\b/i.test(
              l,
            ),
          ),
  );

  const result: ParsedJdContentDto = {
    jobTitle,
    company,
    experienceLevel,
    roleType,
    keywords,
    requirements,
    responsibilities,
  };

  return parsedJdContentSchema.parse(result);
}
