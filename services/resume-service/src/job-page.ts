/**
 * Turns a fetched job page into plain text for review. Runs only inside the upload worker
 * (`runUploadWorker`): hostile markup makes these regexes very slow, and only the worker's
 * time limit can stop them. Keep this module free of imports so the worker starts fast.
 */

/** Pages with less text than this hold no readable job description. */
export const MIN_TEXT = 200;

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  trade: "™",
  reg: "®",
  copy: "©",
  euro: "€",
  pound: "£",
};

function decodeEntities(text: string): string {
  return text.replace(
    /&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi,
    (entity, name: string) => {
      if (!name.startsWith("#")) return NAMED[name.toLowerCase()] ?? entity;
      const code =
        name[1] === "x" || name[1] === "X"
          ? parseInt(name.slice(2), 16)
          : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
        ? String.fromCodePoint(code)
        : "";
    },
  );
}

/** One line per block; control characters and repeated spaces removed. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\p{Cc}/gu, (c) => (c === "\n" ? c : ""))
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

const DROP =
  /<(script|style|noscript|template|svg|iframe|form|button|select|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const CHROME = /<(nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const BLOCK =
  /<\/?(?:p|div|section|article|main|ul|ol|li|h[1-6]|br|tr|table|blockquote|pre|dl|dt|dd|hr)\b[^>]*>/gi;

/** Plain text for review; output is never rendered as HTML, so tag soup only affects quality. */
export function htmlToText(html: string): string {
  return tidy(
    decodeEntities(
      html
        .replace(/<!--[\s\S]*?-->/g, " ")
        .replace(DROP, " ")
        .replace(/<li\b[^>]*>/gi, "\n• ")
        .replace(BLOCK, "\n")
        .replace(/<[^>]*>/g, ""),
    ),
  );
}

interface Posting {
  title?: string;
  company?: string;
  description: string;
}

function findPosting(value: unknown, depth = 0): Posting | undefined {
  if (depth > 6 || !value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findPosting(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const types = ([] as unknown[]).concat(record["@type"]);
  if (types.includes("JobPosting") && typeof record.description === "string") {
    const organization = record.hiringOrganization as
      { name?: unknown } | undefined;
    return {
      description: record.description,
      ...(typeof record.title === "string" ? { title: record.title } : {}),
      ...(typeof organization?.name === "string"
        ? { company: organization.name }
        : {}),
    };
  }
  for (const child of Object.values(record)) {
    const found = findPosting(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** Prefers schema.org JobPosting data, which most job boards publish; falls back to the page's main text. */
export function extractJobText(html: string): { title?: string; text: string } {
  for (const match of html.matchAll(
    /<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    let posting: Posting | undefined;
    try {
      posting = findPosting(JSON.parse(match[1] ?? ""));
    } catch {
      continue;
    }
    if (!posting) continue;
    // Some boards entity-escape the description HTML inside JSON.
    const source = /<[a-z]/i.test(posting.description)
      ? posting.description
      : decodeEntities(posting.description);
    const description = htmlToText(source);
    const title = posting.title && tidy(decodeEntities(posting.title));
    const heading = [title, posting.company && tidy(posting.company)]
      .filter(Boolean)
      .join(" — ");
    if (description.length >= MIN_TEXT)
      return {
        ...(title ? { title } : {}),
        text: heading ? `${heading}\n${description}` : description,
      };
  }
  const withoutChrome = html.replace(DROP, " ").replace(CHROME, " ");
  const region =
    /<main\b[^>]*>([\s\S]*?)<\/main\s*>/i.exec(withoutChrome)?.[1] ??
    /<article\b[^>]*>([\s\S]*?)<\/article\s*>/i.exec(withoutChrome)?.[1] ??
    /<body\b[^>]*>([\s\S]*)<\/body\s*>/i.exec(withoutChrome)?.[1] ??
    withoutChrome;
  const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)?.[1];
  const cleanTitle = title && tidy(decodeEntities(title));
  return {
    ...(cleanTitle ? { title: cleanTitle } : {}),
    text: htmlToText(region),
  };
}

/** Plain text is tidied; HTML prefers its JobPosting data. */
export function pageText(
  body: string,
  mime: string,
): { title?: string; text: string } {
  return mime === "text/plain" ? { text: tidy(body) } : extractJobText(body);
}
