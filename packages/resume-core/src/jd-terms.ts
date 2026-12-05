// Deterministic JD reading shared by the resume service and the browser. Pure: no I/O.
export interface JdKeyword {
  name: string;
  category: "technical" | "soft_skills" | "domain" | "tools" | "education";
  required: boolean;
  evidence: string;
}

// Comprehensive catalog of common tech and industry keywords by category
const KEYWORD_CATALOG: Array<{
  name: string;
  category: JdKeyword["category"];
  aliases?: string[];
}> = [
  // Languages & Core Runtimes
  { name: "TypeScript", category: "technical" },
  { name: "JavaScript", category: "technical" },
  { name: "Python", category: "technical", aliases: ["Pythin"] },
  { name: "Node.js", category: "technical", aliases: ["Node", "NodeJS"] },
  { name: "Java", category: "technical" },
  { name: "Go", category: "technical", aliases: ["Golang"] },
  { name: "Rust", category: "technical" },
  { name: "C++", category: "technical" },
  { name: "C#", category: "technical", aliases: [".NET", "DotNet"] },
  { name: "Ruby", category: "technical" },
  { name: "PHP", category: "technical" },
  { name: "Swift", category: "technical" },
  { name: "Kotlin", category: "technical" },
  { name: "SQL", category: "technical" },
  { name: "HTML5", category: "technical", aliases: ["HTML"] },
  { name: "CSS3", category: "technical", aliases: ["CSS"] },

  // Data engineering vocabulary used by imported informal JDs.
  {
    name: "BigQuery",
    category: "tools",
    aliases: ["Google BigQuery", "GCP BQ", "BQ"],
  },
  { name: "Airflow", category: "tools", aliases: ["Apache Airflow"] },
  { name: "Spark", category: "tools", aliases: ["Apache Spark", "PySpark"] },
  { name: "Hive", category: "tools", aliases: ["Apache Hive"] },
  {
    name: "HDFS",
    category: "tools",
    aliases: ["Hadoop Distributed File System"],
  },
  { name: "ETL", category: "domain", aliases: ["Extract Transform Load"] },
  { name: "Data modeling", category: "domain", aliases: ["Data modelling"] },
  {
    name: "Data migration",
    category: "domain",
    aliases: ["Data conversion", "conv/migration"],
  },
  { name: "HR", category: "domain", aliases: ["Human Resources"] },
  // Frameworks & Libraries
  { name: "React", category: "technical", aliases: ["React.js", "ReactJS"] },
  { name: "Next.js", category: "technical", aliases: ["NextJS"] },
  { name: "Vue.js", category: "technical", aliases: ["Vue", "VueJS"] },
  { name: "Angular", category: "technical" },
  { name: "Svelte", category: "technical" },
  { name: "Tailwind CSS", category: "technical", aliases: ["Tailwind"] },
  { name: "Express", category: "technical", aliases: ["Express.js"] },
  { name: "Fastify", category: "technical" },
  { name: "Hono", category: "technical" },
  { name: "Django", category: "technical" },
  { name: "Flask", category: "technical" },
  { name: "Spring Boot", category: "technical", aliases: ["Spring"] },
  { name: "GraphQL", category: "technical" },
  { name: "REST API", category: "technical", aliases: ["REST", "RESTful"] },
  { name: "gRPC", category: "technical" },

  // Databases & Storage
  { name: "PostgreSQL", category: "tools", aliases: ["Postgres"] },
  { name: "MySQL", category: "tools" },
  { name: "MongoDB", category: "tools", aliases: ["Mongo"] },
  { name: "Redis", category: "tools" },
  { name: "Prisma", category: "tools" },
  { name: "Elasticsearch", category: "tools" },
  { name: "DynamoDB", category: "tools" },
  { name: "Cassandra", category: "tools" },
  { name: "pgvector", category: "tools" },

  // Cloud & Infrastructure / DevOps
  { name: "AWS", category: "tools", aliases: ["Amazon Web Services"] },
  {
    name: "GCP",
    category: "tools",
    aliases: ["Google Cloud", "Google Cloud Platform"],
  },
  { name: "Azure", category: "tools", aliases: ["Microsoft Azure"] },
  { name: "Docker", category: "tools" },
  { name: "Kubernetes", category: "tools", aliases: ["K8s"] },
  { name: "Terraform", category: "tools" },
  { name: "CI/CD", category: "tools", aliases: ["Continuous Integration"] },
  { name: "GitHub Actions", category: "tools" },
  { name: "Linux", category: "tools" },
  { name: "Kafka", category: "tools" },
  { name: "RabbitMQ", category: "tools" },

  // Architecture & Engineering Practices
  { name: "Microservices", category: "domain" },
  { name: "Microfrontends", category: "domain" },
  { name: "Distributed Systems", category: "domain" },
  { name: "System Design", category: "domain" },
  { name: "TDD", category: "domain", aliases: ["Test Driven Development"] },
  { name: "Performance Optimization", category: "domain" },
  {
    name: "Security",
    category: "domain",
    aliases: ["Cybersecurity", "InfoSec"],
  },
  { name: "OAuth", category: "domain", aliases: ["OAuth2", "OIDC"] },
  {
    name: "Machine Learning",
    category: "domain",
    aliases: ["ML", "Deep Learning", "AI"],
  },
  {
    name: "LLM",
    category: "domain",
    aliases: ["Large Language Models", "Generative AI"],
  },

  // Developer Tools & Testing
  { name: "Git", category: "tools" },
  { name: "GitHub", category: "tools" },
  { name: "GitLab", category: "tools" },
  { name: "Vitest", category: "tools" },
  { name: "Jest", category: "tools" },
  { name: "Cypress", category: "tools" },
  { name: "Playwright", category: "tools" },
  { name: "Jira", category: "tools" },
  { name: "Figma", category: "tools" },

  // Soft Skills & Collaboration
  { name: "Agile", category: "soft_skills", aliases: ["Scrum", "Kanban"] },
  { name: "Communication", category: "soft_skills" },
  { name: "Leadership", category: "soft_skills" },
  { name: "Mentoring", category: "soft_skills" },
  { name: "Problem Solving", category: "soft_skills" },
  { name: "Collaboration", category: "soft_skills", aliases: ["Teamwork"] },
  { name: "Code Review", category: "soft_skills" },

  // Education
  {
    name: "Computer Science",
    category: "education",
    aliases: ["B.S. in Computer Science", "BS CS", "Computer Engineering"],
  },
];

/**
 * Sanitizes input text to neutralize prompt injections and script tags.
 */
export function sanitizeJdText(rawText: string): string {
  return (
    rawText
      .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
      .replace(
        /\b(ignore (?:all )?previous instructions|system prompt|reveal secrets|DAN mode|jailbreak|disregard previous)\b/gi,
        "[neutralized-instruction]",
      )
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
  ); // strip non-printable controls
}

export interface JdSections {
  header: string[];
  requirements: string[];
  preferred: string[];
  responsibilities: string[];
  about: string[];
  other: string[];
}

function splitJdSections(lines: string[]): JdSections {
  const sections: JdSections = {
    header: [],
    requirements: [],
    preferred: [],
    responsibilities: [],
    about: [],
    other: [],
  };

  type SectionKey = keyof JdSections;
  let currentSection: SectionKey = "header";

  const reqPattern =
    /^(?:#+\s*)?(?:requirements|qualifications|what you(?:'ll| will)? bring|what we(?:'re| are) looking for|must[ -]haves?|basic qualifications|minimum qualifications|skills & requirements|common skil[l]?s|common skills)/i;
  const prefPattern =
    /^(?:#+\s*)?(?:preferred qualifications|nice[ -]to[ -]haves?|bonus points|preferred skills|plus if you have|good to have)/i;
  const respPattern =
    /^(?:#+\s*)?(?:responsibilities|what you(?:'ll| will)? do|key responsibilities|duties|core responsibilities|role overview|the role|scope of work)/i;
  const aboutPattern =
    /^(?:#+\s*)?(?:about (?:us|the company|our team)|company overview|who we are)/i;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (
      /\b(additional skill|preferred|nice to have|bonus)\b/i.test(trimmed) &&
      !prefPattern.test(trimmed)
    ) {
      sections.preferred.push(trimmed);
      continue;
    }
    if (prefPattern.test(trimmed)) {
      currentSection = "preferred";
      continue;
    }
    if (reqPattern.test(trimmed)) {
      currentSection = "requirements";
      const inline = trimmed
        .replace(reqPattern, "")
        .replace(/^[\s:-]+/, "")
        .trim();
      if (inline) sections.requirements.push(inline);
      continue;
    }
    if (respPattern.test(trimmed)) {
      currentSection = "responsibilities";
      continue;
    }
    if (aboutPattern.test(trimmed)) {
      currentSection = "about";
      continue;
    }

    // Check if line looks like a major new heading
    if (
      /^(?:#+\s*)?[A-Z][A-Za-z0-9\s&,/]{2,40}:?$/.test(trimmed) &&
      trimmed.length < 50
    ) {
      // If it doesn't match known sections, put in other
      if (currentSection !== "header") {
        currentSection = "other";
      }
    }

    sections[currentSection].push(trimmed);
  }

  return sections;
}

function extractKeywords(rawText: string, sections: JdSections): JdKeyword[] {
  const foundKeywords: JdKeyword[] = [];
  const seen = new Set<string>();

  const reqText = sections.requirements.join("\n").toLowerCase();
  const allLines = rawText.split("\n");

  for (const item of KEYWORD_CATALOG) {
    const names = [item.name, ...(item.aliases || [])];
    let matchedName: string | null = null;
    let evidence = "";

    for (const term of names) {
      // Escape for regex word boundary
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(
        `(^|[^a-zA-Z0-9_])${escaped}([^a-zA-Z0-9_]|$)`,
        "i",
      );

      if (regex.test(rawText)) {
        matchedName = item.name;
        // Find line containing it for evidence
        for (const line of allLines) {
          if (regex.test(line)) {
            evidence = line.trim().slice(0, 300);
            break;
          }
        }
        break;
      }
    }

    if (matchedName && !seen.has(matchedName)) {
      seen.add(matchedName);

      // Determine if required or preferred
      const lowerName = matchedName.toLowerCase();
      const variants = [
        lowerName,
        ...(item.aliases ?? []).map((v) => v.toLowerCase()),
      ];
      const inReqSection = variants.some((v) => reqText.includes(v));
      const isExplicitMust = /\b(must have|required|essential|minimum)\b/i.test(
        evidence,
      );

      const required = isExplicitMust || inReqSection;

      foundKeywords.push({
        name: matchedName,
        category: item.category,
        required,
        evidence: evidence || `Found in job description: ${matchedName}`,
      });
    }
  }

  return foundKeywords;
}

/** Sanitized JD text, its non-empty lines, sections and catalog keywords. */
export function readJdText(rawJd: string) {
  const text = sanitizeJdText(rawJd);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const sections = splitJdSections(lines);
  return { text, lines, sections, keywords: extractKeywords(text, sections) };
}

/** The keyword set `computeJdMatch` scores: the required terms when the JD labels any, otherwise all. */
export function jdTerms(rawJd: string): string[] {
  const { keywords } = readJdText(rawJd);
  const required = keywords.filter((k) => k.required);
  return (required.length ? required : keywords).map((k) => k.name);
}
