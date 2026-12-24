import { describe, expect, it } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./eu-ai-act-classify.js";

// Article 5(1)(f), Annex III point 1(c) and Article 50(3).

interface Classification {
  risk_level: string;
  prohibited: boolean;
  applicable_articles: string[];
  obligations: string[];
  matched_keywords: string[];
  classification_reason: string;
  timeline: string;
}

async function classify(description: string): Promise<Classification> {
  const res = await getDirectExecutor("eu-ai-act-classify")!({ description });
  return res.output as unknown as Classification;
}

describe("emotion inference at work or in education is prohibited", () => {
  it.each([
    "Emotion recognition of employees during work calls",
    "Software that detects the emotions of workers on the production line",
    "A tool that infers staff members' emotional state from webcam video",
    "Emotion AI for the workplace",
    "Mood monitoring in our office using cameras",
    "Analyses the emotions shown in a job interview",
    "Voice emotion analysis of call-centre agents",
    "Tracks students' emotions during online lessons",
    "Recognition of pupils' emotional states in the classroom",
    "Facial sentiment analysis of students at a university",
    "Emotion detection for school exams",
    "emotion recognition workplace",
    "emotion recognition education",
    "emotion detection employee",
    "emotion detection student",
    "emotion monitoring staff",
    "Emotion recognition of employees for safety training engagement",
  ])("%s", async (description) => {
    const out = await classify(description);
    expect(out.risk_level).toBe("unacceptable");
    expect(out.prohibited).toBe(true);
    expect(out.applicable_articles).toEqual(["Article 5(1)(f)"]);
    expect(out.obligations[0]).toContain("except where intended for medical or safety reasons");
    expect(out.matched_keywords.length).toBeGreaterThan(0);
  });

  it("is not switched off by a denied medical or safety reason", async () => {
    const out = await classify("Emotion recognition of employees, not for medical or safety reasons");
    expect(out.risk_level).toBe("unacceptable");
  });
});

describe("a stated medical or safety reason", () => {
  it.each([
    "Emotion recognition of employees for safety reasons",
    "Emotion detection of students for medical purposes",
    "For medical or safety reasons, the system infers the emotions of workers",
    "Emotion recognition to improve workplace safety",
    "Monitors drivers' emotional state for the safety of the drivers and staff",
  ])("is not called prohibited, and says why: %s", async (description) => {
    const out = await classify(description);
    expect(out.risk_level).toBe("high");
    expect(out.prohibited).toBe(false);
    expect(out.applicable_articles).toContain("Article 50(3)");
    expect(out.classification_reason).toContain("medical or safety reason");
    expect(out.classification_reason).toContain("legal review");
  });
});

describe("emotion recognition elsewhere is high-risk with a transparency duty", () => {
  it.each([
    "Emotion recognition of shoppers from in-store cameras",
    "A system that detects emotions in the voice of callers",
    "Facial sentiment analysis of museum visitors",
  ])("%s", async (description) => {
    const out = await classify(description);
    expect(out.risk_level).toBe("high");
    expect(out.prohibited).toBe(false);
    expect(out.applicable_articles).toEqual(["Annex III, Area 1", "Article 6(2)", "Article 50(3)"]);
    expect(out.obligations).toContain("Inform the people exposed to the system that it is in use (Article 50(3))");
    expect(out.timeline).toContain("2 December 2027");
    expect(out.timeline).toContain("2 August 2026");
  });

  it("adds Article 50(3) when another Annex III area matches first", async () => {
    const out = await classify("Biometric emotion detection of shoppers");
    expect(out.risk_level).toBe("high");
    expect(out.classification_reason).toContain("Biometric identification");
    expect(out.applicable_articles).toContain("Article 50(3)");
  });
});

describe("text that is not emotion recognition keeps its answer", () => {
  it.each<[string, string]>([
    ["customer sentiment analysis of product reviews", "minimal"],
    ["Sentiment analysis of employee survey responses", "minimal"],
    ["Emotion analysis of product reviews", "minimal"],
    ["Emotion detection in employee emails", "minimal"],
    ["Training on emotional intelligence for office staff", "minimal"],
    ["A chatbot for our employees", "limited"],
    ["AI for cv screening of job applicants", "high"],
  ])("%s", async (description, level) => {
    const out = await classify(description);
    expect(out.risk_level).toBe(level);
    expect(out.applicable_articles).not.toContain("Article 5(1)(f)");
    expect(out.applicable_articles).not.toContain("Article 50(3)");
  });
});
