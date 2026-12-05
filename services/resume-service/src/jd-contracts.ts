import { z } from "zod";

export const parsedKeywordSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    category: z.enum(["technical", "soft_skills", "domain", "tools", "education", "general"]),
    required: z.boolean().default(false),
    evidence: z.string().trim().max(500).default(""),
  })
  .strict();

export type ParsedKeywordDto = z.infer<typeof parsedKeywordSchema>;

export const parsedJdContentSchema = z
  .object({
    jobTitle: z.string().trim().max(200),
    company: z.string().trim().max(200),
    experienceLevel: z
      .enum(["entry", "mid", "senior", "lead", "executive", "unknown"])
      .nullable()
      .default(null),
    roleType: z
      .enum(["full-time", "part-time", "contract", "internship", "remote", "hybrid", "unknown"])
      .nullable()
      .default(null),
    keywords: z.array(parsedKeywordSchema).default([]),
    requirements: z.array(z.string().trim().max(1000)).default([]),
    responsibilities: z.array(z.string().trim().max(1000)).default([]),
  })
  .strict();

export type ParsedJdContentDto = z.infer<typeof parsedJdContentSchema>;
