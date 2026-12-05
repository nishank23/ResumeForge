/**
 * Reads a public job posting the user links to and returns plain text for them to review.
 *
 * SSRF guards: https on port 443 only, no credentials, every DNS answer must be a public
 * address and the socket is pinned to the checked address (no DNS rebinding), each
 * redirect is re-checked, and size, type and time are bounded. No cookies or auth are
 * sent, so sign-in-only pages (for example LinkedIn or Indeed) fail and the user pastes.
 */
import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/** Matches the job description limit of the tailoring and job fit inputs. */
export const JOB_TEXT_LIMIT = 12_000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const MIN_TEXT = 200;

export type JobLinkCode =
  | "job_link_invalid"
  | "job_link_blocked"
  | "job_link_unavailable"
  | "job_link_unreadable";

export class JobLinkError extends Error {
  constructor(
    readonly code: JobLinkCode,
    message: string,
  ) {
    super(message);
    this.name = "JobLinkError";
  }
}

export interface JobLinkResult {
  text: string;
  title?: string;
  host: string;
  truncated: boolean;
}

const PASTE = "Paste the job description instead.";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(network, prefix, "ipv4");
// Inside global unicast: IETF/Teredo, documentation and 6to4 (which can embed private IPv4).
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  blocked.addSubnet(network, prefix, "ipv6");
const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");

/** True only for globally routable unicast addresses; IPv4-mapped, NAT64, ULA and link-local IPv6 fail. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6)
    return (
      globalUnicast.check(address, "ipv6") && !blocked.check(address, "ipv6")
    );
  return false;
}

/** Validates the user's link before any network access; URL parsing normalises numeric IPv4 forms. */
export function parseJobLink(raw: string): URL {
  let url: URL;
  try {
    if (raw.length > 2048) throw new Error("too long");
    url = new URL(raw.trim());
  } catch {
    throw new JobLinkError(
      "job_link_invalid",
      "Enter a full https:// link to the job posting.",
    );
  }
  if (url.protocol !== "https:")
    throw new JobLinkError(
      "job_link_invalid",
      "Use a secure https:// link to the job posting.",
    );
  if (url.username || url.password || url.port)
    throw new JobLinkError(
      "job_link_invalid",
      "Use a standard https:// link without sign-in details or a port.",
    );
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    isIP(host)
      ? !isPublicAddress(host)
      : !host.includes(".") ||
        /\.(localhost|local|internal|lan|home\.arpa)\.?$/i.test(host)
  )
    throw new JobLinkError(
      "job_link_blocked",
      `That link points to a private network. ${PASTE}`,
    );
  url.hash = "";
  return url;
}

export type Resolve = (host: string) => Promise<LookupAddress[]>;
export interface JobLinkResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: AsyncIterable<Uint8Array>;
  /** Stops reading and frees the socket. */
  close: () => void;
}
export type Transport = (
  url: URL,
  address: LookupAddress,
  signal: AbortSignal,
) => Promise<JobLinkResponse>;

const header = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) ?? "";

const resolveAll: Resolve = (host) => lookup(host, { all: true });

async function publicAddress(
  url: URL,
  resolve: Resolve,
): Promise<LookupAddress> {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const family = isIP(host);
  if (family) return { address: host, family };
  const answers = await resolve(host).catch(() => {
    throw new JobLinkError(
      "job_link_unavailable",
      `That site could not be found. ${PASTE}`,
    );
  });
  // Any private answer rejects the host: a split-horizon name must never reach internal services.
  const [first] = answers;
  if (!first || answers.some((a) => !isPublicAddress(a.address)))
    throw new JobLinkError(
      "job_link_blocked",
      `That link points to a private network. ${PASTE}`,
    );
  return first;
}

function decompress(response: JobLinkResponse): AsyncIterable<Uint8Array> {
  const encoding = header(response.headers["content-encoding"])
    .trim()
    .toLowerCase();
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "br"
        ? createBrotliDecompress()
        : encoding === "deflate"
          ? createInflate()
          : undefined;
  if (!decoder) {
    if (encoding && encoding !== "identity")
      throw new JobLinkError(
        "job_link_unreadable",
        `That page uses an unsupported encoding. ${PASTE}`,
      );
    return response.body;
  }
  // The byte cap applies after decompression, so a compressed bomb still stops at MAX_BYTES.
  return pipeline(Readable.from(response.body), decoder, () => {});
}

/** Socket lookup that answers only with the address that passed the public-address check. */
export function pinnedLookup(pinned: LookupAddress): LookupFunction {
  return (_host, options, callback) => {
    if (options.all) callback(null, [pinned]);
    else callback(null, pinned.address, pinned.family);
  };
}

const httpsTransport: Transport = (url, pinned, signal) =>
  new Promise((resolve, reject) => {
    const outgoing = request(
      url,
      {
        method: "GET",
        signal,
        agent: false,
        lookup: pinnedLookup(pinned),
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; ResumeForgeJobLink/1.0)",
          Accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
          "Accept-Encoding": "gzip, deflate, br",
          "Accept-Language": "en",
        },
      },
      (response) => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: response,
          close: () => response.destroy(),
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });

async function readCapped(response: JobLinkResponse): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of decompress(response)) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) {
      response.close();
      throw new JobLinkError(
        "job_link_unreadable",
        `That page is too large to read. ${PASTE}`,
      );
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function decodeText(bytes: Uint8Array, contentType: string): string {
  const head = Buffer.from(bytes.subarray(0, 2048)).toString("latin1");
  const label =
    /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(head)?.[1] ??
    "utf-8";
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

export function createJobLinkFetcher(
  deps: { resolve?: Resolve; transport?: Transport; timeoutMs?: number } = {},
) {
  const resolve = deps.resolve ?? resolveAll;
  const transport = deps.transport ?? httpsTransport;
  return async function fetchJobLink(raw: string): Promise<JobLinkResult> {
    const signal = AbortSignal.timeout(deps.timeoutMs ?? 12_000);
    let url = parseJobLink(raw);
    try {
      for (let hop = 0; ; hop++) {
        const response = await transport(
          url,
          await publicAddress(url, resolve),
          signal,
        );
        const location = header(response.headers.location);
        if (response.status >= 300 && response.status < 400 && location) {
          response.close();
          if (hop >= MAX_REDIRECTS)
            throw new JobLinkError(
              "job_link_unavailable",
              `That link redirects too many times. ${PASTE}`,
            );
          // Every hop gets the same scheme, port, host and address checks as the first link.
          url = parseJobLink(new URL(location, url).href);
          continue;
        }
        if (response.status < 200 || response.status >= 300) {
          response.close();
          throw new JobLinkError(
            "job_link_unavailable",
            `That page could not be opened. It may need sign-in or block automated access. ${PASTE}`,
          );
        }
        const contentType = header(response.headers["content-type"]);
        const mime = (contentType.split(";")[0] ?? "").trim().toLowerCase();
        if (
          !["text/html", "application/xhtml+xml", "text/plain"].includes(mime)
        ) {
          response.close();
          throw new JobLinkError(
            "job_link_unreadable",
            `That link is not a web page. ${PASTE}`,
          );
        }
        const body = decodeText(await readCapped(response), contentType);
        const extracted =
          mime === "text/plain" ? { text: tidy(body) } : extractJobText(body);
        if (extracted.text.length < MIN_TEXT)
          throw new JobLinkError(
            "job_link_unreadable",
            `No job description was found on that page; it may only load in a browser. ${PASTE}`,
          );
        const truncated = extracted.text.length > JOB_TEXT_LIMIT;
        const text = truncated
          ? extracted.text.slice(
              0,
              Math.max(
                extracted.text.lastIndexOf("\n", JOB_TEXT_LIMIT),
                JOB_TEXT_LIMIT - 200,
              ),
            )
          : extracted.text;
        return {
          text,
          ...(extracted.title ? { title: extracted.title } : {}),
          host: url.hostname,
          truncated,
        };
      }
    } catch (error) {
      if (error instanceof JobLinkError) throw error;
      throw new JobLinkError(
        "job_link_unavailable",
        signal.aborted
          ? `That page took too long to respond. ${PASTE}`
          : `That page could not be opened. ${PASTE}`,
      );
    }
  };
}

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

/** Per-user sliding hour window; in memory like the AI caps (one resume-service process). */
export function createJobLinkLimiter(
  perHour = 20,
  now: () => number = Date.now,
) {
  const HOUR = 3_600_000;
  const recent = new Map<string, number[]>();
  return (userId: string): number => {
    const time = now();
    for (const [key, stamps] of recent) {
      const kept = stamps.filter((stamp) => time - stamp < HOUR);
      if (kept.length) recent.set(key, kept);
      else recent.delete(key);
    }
    const stamps = recent.get(userId) ?? [];
    if (stamps.length >= perHour)
      return Math.max(1, Math.ceil(((stamps[0] ?? time) + HOUR - time) / 1000));
    stamps.push(time);
    recent.set(userId, stamps);
    return 0;
  };
}
