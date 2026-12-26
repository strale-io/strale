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

  it.each([
    "Employee emotion detection",
    "Emotion recognition on staff",
    "Emotion recognition for staff",
    "Emotion recognition during hiring",
    "Emotion recognition at work",
    "Emotion recognition of teachers",
    "Emotion recognition of candidates in recruitment video interviews",
    "Emotion recognition of job applicants",
    "Emotion detection of learners",
    "Emotion recognition of children in kindergarten",
    "Detects whether employees are happy or angry from their facial expressions",
    "Reads students' feelings using webcam",
    "Emotional recognition of employees",
    "Affect recognition for our workers",
    "Emotion-sensing of employees",
    "Detects stress and anger in employees' voices",
    "Detects anger, fear and other emotions of employees",
    "In the office, it recognises emotions, moods and reactions from camera feeds",
    "Watches warehouse workers and analyses their emotions",
    "Without storing any footage, the tool detects emotions of employees",
    "We have disabled customer tracking and now detect emotions of employees",
    "We removed the limits on emotion recognition of employees",
    "Detects emotions of employees unless they have disabled the camera",
    "There is no use of cameras, but the tool detects emotions of employees by voice",
    "The tool does not store video, but it detects emotions of employees",
    "Emotion recognition of employees is not used for marketing",
    "Emotion recognition of employees. Safety reasons do not apply.",
    "Emotion recognition of employees. No customer reviews of text are used.",
    "Emotion recognition of employees, not for medical or safety reasons",
    "Emotion recognition of employees. It isn't for medical purposes.",
    "Emotion recognition of employees, never used for safety reasons",
    "Emotion recognition of employees to support safety equipment sales",
    "Emotion recognition of employees for safety equipment sales",
    "Emotion recognition of employees for stress and burnout monitoring",
    "An AI that reads how students feel during exams",
    "Monitors employees to detect their emotions",
    "Without their knowledge, detects emotions of employees",
  ])("%s", async (description) => {
    const out = await classify(description);
    expect(out.risk_level).toBe("unacceptable");
    expect(out.applicable_articles).toEqual(["Article 5(1)(f)"]);
  });

  it("says what it was matched from, whom it assumed, the exception and legal review", async () => {
    const named = await classify("Emotion recognition of employees during work calls");
    expect(named.classification_reason).toContain("description's wording");
    expect(named.classification_reason).toContain("workers, job applicants or students");
    expect(named.classification_reason).toContain("medical or safety reasons");
    expect(named.classification_reason).toContain("legal review");
    const setting = await classify("Emotion recognition in the workplace");
    expect(setting.classification_reason).toContain("assumed");
    expect(setting.classification_reason).toContain("in the workplace");
  });
});

describe("other or unclear subjects are flagged high-risk, not prohibited and not cleared", () => {
  it.each([
    "Emotion recognition of customers, shown to store staff",
    "Detects the emotions of callers so call centre agents can respond better",
    "Emotion recognition of patients by hospital staff",
    "Emotion recognition of cinema audiences, developed by university researchers",
    "Our staff use emotion detection on shoppers",
    "AI call center agent that detects caller emotions",
    "Staff use it to detect the emotions of customers",
    "Shows staff emotions of customers detected by camera",
    "Emotion AI for staff who serve customers",
    "Detects emotions of visitors at our office",
    "Detects whether people are happy or angry from their facial expressions",
    "Detects feelings using webcam",
    "We use cameras to detect whether our drivers are angry",
    "Emotion recognition. The vendor also sells tools for schools.",
    "Emotion detection that our office bought",
  ])("%s", async (description) => {
    const out = await classify(description);
    expect(out.risk_level).toBe("high");
    expect(out.prohibited).toBe(false);
    expect(out.applicable_articles).toContain("Article 50(3)");
    expect(out.classification_reason).toContain("Article 5(1)(f) prohibits");
    expect(out.classification_reason).toContain("workers or students");
    expect(out.classification_reason).toContain("medical or safety reasons");
  });
});

describe("wording that says no recognition is done contributes nothing", () => {
  it.each<[string, string]>([
    ["The system does not detect emotions of employees", "minimal"],
    ["A scheduling tool for employees. It does not perform emotion recognition.", "minimal"],
    ["HR chatbot for staff without emotion recognition", "limited"],
    ["Employee attendance tracking; emotions are never analysed", "minimal"],
    ["No emotion recognition of employees is performed", "minimal"],
    ["Emotion recognition of employees is not used", "minimal"],
    ["The tool doesn't record, store or detect the emotions of staff", "minimal"],
  ])("%s", async (description, level) => {
    const out = await classify(description);
    expect(out.risk_level).toBe(level);
    expect(out.applicable_articles).not.toContain("Article 50(3)");
  });
});

describe("a negation of something else does not clear the system", () => {
  it.each([
    "No consent is asked for emotion recognition of employees",
    "With no human review, the system detects the emotions of employees",
    "Employees are not told that the system detects their emotions",
    "Emotion recognition of employees is enabled by default and can be turned off",
    "Emotion recognition of employees which cannot be disabled",
    "There is no opt out from our emotion recognition workplace software",
    "There is no human review of the emotion detection employee tool",
    "The system does not use text and infers the emotions of employees from their voices",
    "The system does not only detect the emotions of employees, it scores them",
    "Emotion recognition of employees is not disclosed to them",
    "Emotion recognition workplace tool used on customers and staff",
    "The platform detects the emotions of employees and does not use text analysis.",
    "Emotion detection of employees is disabled on weekends.",
    "AI proctoring that flags nervous students by reading their facial expressions",
    "Webcam software that detects whether students are bored or confused during online classes",
    "Detects the emotions of employees and reduces stress",
    "Software to improve productivity and detect emotions of employees",
  ])("%s", async (description) => {
    const out = await classify(description);
    expect(out.risk_level).toBe("unacceptable");
  });

  it("leaves who is observed open when the wording does", async () => {
    expect((await classify("Employees cannot opt out of emotion recognition")).risk_level).toBe("high");
  });

  it.each([
    "Our product for employees is not able to detect emotions",
    "It does not attempt to infer the emotions of students",
    "The camera is not used to detect the emotions of staff",
    "Without any detection of emotions, it counts employees in the office",
    "Emotion recognition of employees is permanently disabled",
    "Emotion recognition of employees is excluded.",
    "We have disabled emotion recognition for all employees.",
    "A hiring tool that ranks candidates by skills, with no use of video or emotion analysis.",
    "We have no features that detect the emotions of employees.",
    "We removed employee emotion detection from the product last year.",
    "A policy tool that helps companies detect prohibited AI such as emotion recognition in the workplace.",
  ])("is still read when it is about the recognition: %s", async (description) => {
    expect((await classify(description)).risk_level).toBe("minimal");
  });
});

describe("a benefit, an email report or a chat product beside it does not clear the system", () => {
  it.each([
    "Emotion recognition education platform that helps teachers understand their students.",
    "Reduce turnover with emotion recognition workplace analytics.",
    "Boost productivity with our emotion monitoring staff dashboard.",
    "Emotion recognition workplace tool that emails weekly reports to managers.",
    "Emotion detection employee dashboard with weekly email reports.",
    "Prevents burnout by detecting emotions of employees.",
    "Emotion recognition of employees with weekly email reports to managers.",
    "Detects emotions of employees and posts the results to Slack.",
    "Prevents burnout by monitoring staff stress in voice calls.",
  ])("%s", async (description) => {
    expect((await classify(description)).risk_level).toBe("unacceptable");
  });
});

describe("opinions and self-help are not emotion recognition", () => {
  it.each([
    "Employee engagement platform that analyses feedback to show how staff feel",
    "Anonymous polls that track how students feel about campus life",
    "HR assistant that analyses exit interviews to learn how staff feel about management",
    "A chatbot that helps students identify their emotions and talk about them",
    "Tool that tracks how employees feel about the new office",
    "Students report their emotions each morning and the school tracks trends.",
    "Tool that measures employees' feelings about management.",
    "Interview coach that analyses speech and helps nervous candidates prepare.",
    "Voice bot that tracks deliveries and keeps workers happy.",
    "Employee engagement platform that measures how employees feel at work and suggests improvements.",
    "Office air quality monitoring to improve how employees feel at work.",
    "Mental health app where students track their emotions with daily check-ins.",
    "Voice recognition typing tool that reduces stress for employees.",
    "Pronunciation app: speech recognition that helps students overcome their anxiety about speaking English.",
    "Presentation trainer for students that analyses their speech pace and reduces their stress.",
  ])("%s", async (description) => {
    const out = await classify(description);
    expect(["minimal", "limited"]).toContain(out.risk_level);
  });
});

describe("a stated medical or safety reason", () => {
  it.each([
    "Emotion recognition of employees for safety reasons",
    "Emotion detection of students for medical purposes",
    "For medical or safety reasons, the system infers the emotions of workers",
    "Emotion recognition to improve workplace safety",
    "Emotion recognition of employees for medical reasons",
    "Monitors drivers' emotional state for the safety of the drivers and staff",
    "Emotion recognition of employees, not used for marketing, only for safety reasons",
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
    expect(out.obligations).toContain("Deployers inform the people exposed that the system operates (Article 50(3))");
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
    ["Emotion detection in student essays", "minimal"],
    ["Analyses emotions in staff Slack posts", "minimal"],
    ["Teaches students to recognise emotions in stories", "minimal"],
    ["Tool that analyses mood boards for design staff", "minimal"],
    ["Tracks the market mood for office staff", "minimal"],
    ["Mood tracking questionnaire for employees", "minimal"],
    ["Self-report journal where students track their feelings", "minimal"],
    ["Detects the emotions in song lyrics for a school", "minimal"],
    ["Monitors the mood of employees", "minimal"],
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
