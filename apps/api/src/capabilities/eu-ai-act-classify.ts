import { registerCapability, type CapabilityInput } from "./index.js";

// ─── EU AI Act classification — pure algorithmic, rule-based ─────────────────
// Based on Regulation (EU) 2024/1689 (EU AI Act) as amended by Regulation (EU)
// 2026/1744 of 8 July 2026 (Digital Omnibus on AI, OJ L 24.7.2026), read on
// EUR-Lex on 2026-11-06 (https://eur-lex.europa.eu/eli/reg/2026/1744/oj/eng).
// Its amended Article 113 sets the dates used below:
//   - Article 5 prohibitions in force since 2 February 2025 (the new points
//     5(1)(ba) and (bb), not modelled here, apply from 2 December 2026);
//   - Chapter III Sections 1-3 for Article 6(2) / Annex III high-risk systems
//     apply from 2 December 2027 (Article 6(1) / Annex I systems: 2 August 2028);
//   - Article 50 transparency obligations apply from 2 August 2026, the
//     general application date, which the amendment left unchanged.
// Article 4 (AI literacy, replaced by the amendment) applies to all providers
// and deployers whatever the risk level, so the minimal-risk answer does not
// say there are no obligations at all.
// Update on each amending act or Commission guideline and move this date.
export const EU_AI_ACT_AS_OF = "2026-11-06";

export const HIGH_RISK_ANNEX_III_TIMELINE =
  "Obligations apply from 2 December 2027 (Article 113 as amended by Regulation (EU) 2026/1744)";
export const PROHIBITION_TIMELINE = "Prohibited from 2 February 2025";
export const TRANSPARENCY_TIMELINE = "Transparency obligations apply from 2 August 2026";

interface ClassificationResult {
  system_description_summary: string;
  risk_level: "unacceptable" | "high" | "limited" | "minimal";
  classification_reason: string;
  matched_keywords: string[];
  applicable_articles: string[];
  obligations: string[];
  conformity_assessment_needed: boolean;
  prohibited: boolean;
  timeline: string;
  recommendations: string[];
}

// ─── Keyword/pattern rules ───────────────────────────────────────────────────

interface RiskRule {
  risk_level: "unacceptable" | "high" | "limited";
  category: string;
  keywords: string[];
  /** Used instead of `keywords` by rules a fixed phrase cannot express. */
  match?: (lower: string) => string[];
  applicable_articles: string[];
  obligations: string[];
  conformity_assessment_needed: boolean;
  timeline: string;
}

// ─── Emotion recognition ─────────────────────────────────────────────────────
// Read clause by clause from the description's wording. A negated clause
// contributes nothing. Article 5(1)(f) is applied only when the wording says the
// people observed are workers, applicants or students, or names such a setting
// and no other group. Any other recognition is high-risk, with a note.

const words = (...list: string[]) => `(?:${list.join("|")})`;
const compiled = new Map<string, RegExp>();
/** The pattern as whole words. Kept, because each one is used for every clause. */
const word = (source: string): RegExp => {
  const known = compiled.get(source) ?? new RegExp(`\\b${source}\\b`);
  compiled.set(source, known);
  return known;
};

// Text that is not read from a person's body. "market mood" and "mood board"
// are dropped before matching.
const NOT_ABOUT_PEOPLE = /\b(?:market (?:mood|sentiment)|mood ?boards?)\b/g;
const WRITTEN = words(
  "text", "written", "feedback", "polls?", "exit interviews?", "essays?", "e ?mails?", "messages?", "posts?", "tweets?", "chats?",
  "chat logs?", "(?<!(?:human|manual|legal|independent|performance) )reviews?", "comments?", "surveys?", "questionnaires?", "journals?",
  "diar(?:y|ies)", "news", "articles?", "stor(?:y|ies)", "novels?", "books?", "poems?", "songs?", "lyrics", "music", "pictures", "paintings?",
);
// "emotions in student essays", "analyses emails to detect emotions". A tool that
// only sends an email or a report is not meant.
const FROM_WRITTEN = [
  word(`(?:in|of|from|on|within|across) (?:(?!(?:with|and|to|by|using|that|which)\\b)[\\w']+ ){0,4}?${WRITTEN}`),
  word(`(?:analy[sz]|read|scan|process|summari[sz])\\w* (?:[\\w']+ ){0,3}?${WRITTEN}(?: [\\w']+){0,4}? (?:to|and|for)`),
];
const BODY = words(
  "biometric\\w*", "fac(?:e|es|ial)", "voices?", "vocal", "speech", "expressions?", "webcams?",
  "physiolog\\w*", "heart rate", "eeg", "gestures?", "posture", "gaze", "eye tracking",
);
const BIOMETRIC_WORDS = words(BODY, "audio", "video", "cameras?", "calls?", "wearables?", "keystrokes?", "(?<!exit )interviews?");
const BIOMETRIC = word(BIOMETRIC_WORDS);

const EMOTION = words("emotions?", "emotional (?:states?|responses?|reactions?)", "affective states?");
const MOOD = "moods?"; // counts only with biometric wording
const FEELING = words(
  "happy", "happiness", "angry", "anger", "sad", "sadness", "fear", "afraid", "joy", "anxi\\w+", "frustrat\\w+", "stress(?:ed)?(?! (?:fractures?|cracks?|tests?|points?|corrosion)\\b)",
  "nervous(?:ness)?", "bored(?:om)?", "confused", "confusion", "irritat\\w+", "unhappy", "enthusias\\w+",
); // counts only when it is read from the body
const ACT_NOUN = words("recognition", "detection", "detector", "monitoring", "analysis", "analytics", "tracking", "sensing", "inference", "ai");
const INFER = words(
  "recogni\\w*", "detect\\w*", "infer\\w*", "monitor\\w*", "analy\\w*", "identif\\w*", "track\\w*",
  "measur\\w*", "classif\\w*", "assess\\w*", "read(?:s|ing)?", "sens(?:e|es|ing)", "gaug\\w*", "evaluat\\w*", "scor(?:es?|ing)",
);

const WORKERS_OR_STUDENTS = words(
  "employees?", "staff(?: members?)?", "workers?", "personnel", "workforce", "teachers?",
  "(?:job )?(?:applicants?|candidates?)", "students?", "pupils?", "learners?",
  "children in (?:a |the )?(?:kindergarten|nursery)", "kindergarten children",
  "call cent(?:re|er) (?:agents?|operators?|staff)",
);
const OTHER_GROUP = words(
  "customers?", "shoppers?", "callers?", "patients?", "visitors?", "drivers?", "passengers?", "audiences?",
  "players?", "users?", "consumers?", "clients?", "guests?", "viewers?", "citizens?", "travell?ers?",
  "pedestrians?", "residents?", "attendees?", "members of the public",
) + "(?! (?:service|support|experience|care|satisfaction|relations?|interface)\\b)";
/** The act and what it is done to, so that an emotion merely mentioned beside another act does not count. */
const NAMED_ACT = `(?:emotion(?:al)?|affect|mood|(?:facial|face|voice|vocal)(?: expression)? sentiment)(?: (?:state|expression))? ${ACT_NOUN}`;
const FACIAL_SENTIMENT = "sentiment (?:recognition|detection|analysis) (?:of|from|in) (?:[\\w']+ ){0,3}?(?:faces?|voices?|video)";
const GAP = `(?: (?!(?:that|which|who|by|to|so|with|while)\\b)[\\w'/]+,?){0,6}?`;
const DONE_TO = (what: string) => `${INFER}${GAP} ${what}`;
const PASSIVE = `${EMOTION}(?: [\\w']+){0,4}?(?: (?:is|are|being|be)(?: [\\w']+){0,2}?)? (?:recogni[sz]ed|detected|inferred|monitored|analy[sz]ed|tracked|measured|assessed|scored|read)`;
const ANY_PERSON = () => words(WORKERS_OR_STUDENTS, OTHER_GROUP, "people", "persons?", "someone", "they");
const FEELING_READ = () =>
  `(?:detect|recogni[sz]|infer|flag|read|classif|measur|scor|tell|judg|analy[sz])\\w*(?: (?:whether|if|when|how|the|our|your|their|levels?|of|in|is|are|or|and|look|seem|${ANY_PERSON()}'?s?'?|${FEELING}))*? ${FEELING}`;

// "how employees feel from their facial expressions", "stress in office workers by tracking faces".
const FEEL = () => words(FEELING, "feelings?", `how (?:the |our |their )?${ANY_PERSON()} (?:are |is )?feel(?:s|ing)?(?! about\\b)`);
const FROM_BODY = `(?:from|by|using|through|via|based on|in)(?: [\\w']+){0,4}? ${words("faces?", "facial \\w+", "expressions?", "voices?", "tone of voice", "voice calls?", "voice recordings?", "webcams?", "cameras?", "eeg", "heart rate", "body language")}`;
const FEELING_FROM_BODY = () => `${FEEL()}(?: [\\w']+){0,6}? ${FROM_BODY}`;
const READS_HOW_THEY_FEEL = () => `(?:read|detect|infer|recogni[sz]e|sense)(?:s|ing)? how (?:the |our |their )?${ANY_PERSON()} feel(?! about\\b)`;

// People who note or name emotions themselves, and lessons about emotions:
// "students track their emotions", "teaches pupils to recognise emotions".
const DONE_BY_PEOPLE = () => [
  word(`${ANY_PERSON()}(?: (?:can|may|to|then))? (?:track|log|record|note|rate|report|select|share|express|identify|name|describe|manage|understand|explore|write)(?: down)? (?:their|his|her)(?: own)? ${words(EMOTION, MOOD)}`),
  word(`(?:teach|help|learn|train|practi[sc]|course|lessons?|let|allow)\\w*(?: (?!(?:detect|monitor|infer)\\w*)[\\w']+){0,6}? (?:recogni[sz]|identify|nam|understand|read)\\w* emotions(?! (?:of|on|among|from) (?:the |our |their )?${words(WORKERS_OR_STUDENTS, OTHER_GROUP)})`),
];
const SETTING = new RegExp(
  "\\b(?:" + words(
    "(?:in|at|for|during|within) (?:(?:the|a|an|our|their) )?" +
      words("work(?! (?:of|on)\\b)", "workplaces?", "offices?", "lessons?", "schools?", "education(?:al settings?)?", "recruitment"),
    "workplaces?", "work calls?", "classrooms?", "job interviews?", "recruitment(?: [\\w']+)? interviews?",
    "hiring", "exams?", "examinations?", "(?:recognition|detection) education",
  ) + ")\\b",
);

const TERM = words(EMOTION, "emotion(?:al)?", "affect", MOOD, FEELING, "feelings?", "sentiment");
const DET = `(?:(?:the|our|their|its|all|a|an|each) )?(?:(?:new|remote|school|university|warehouse|office|factory|hospital|store) )?`;
const OTHERS_TOO = `(?:${OTHER_GROUP} (?:and|or) )?`;
const NOT_OF_OTHERS = `(?!(?: [\\w']+)? (?:of|on|from|among) ${DET}${OTHER_GROUP})`;
const ACT = `(?: ${ACT_NOUN})?`;

/** Wording that ties the emotions to workers or students. */
const PEOPLE_LINKS = [
  // "emotions of employees", "emotion recognition on staff"
  `${TERM}${ACT}(?: (?:of|on|among|in))? ${DET}${OTHERS_TOO}${WORKERS_OR_STUDENTS}`,
  // "employee emotion detection", "students' emotions"
  `${WORKERS_OR_STUDENTS}'?(?:s')? (?:(?:current|facial|own) )?${TERM}${NOT_OF_OTHERS}`,
  // "anger in employees' voices"
  `${WORKERS_OR_STUDENTS}(?:'s|')? (?:faces?|facial expressions?|voices?|tone of voice)`,
  // "whether employees are happy"
  `(?:whether|if|when|how) ${DET}${WORKERS_OR_STUDENTS} (?:is|are|feels?|seems?|looks?|sounds?)`,
].map(word);
/** Weaker wording, used only when no other group is named. */
const PEOPLE_LINKS_IF_ALONE = [
  `${TERM}${ACT} for ${DET}${WORKERS_OR_STUDENTS}`,
  `${WORKERS_OR_STUDENTS}\\b[^,]{0,60}?\\btheir (?:[\\w']+ )?${TERM}`,
].map(word);

const NEGATOR = /\b(?:no(?! code\b)|not(?! (?:only|just|merely)\b)|never|without|cannot|nor|neither|none|excluding|excludes?)\b|n't\b/;

// Only a negation of the recognition itself clears a clause: "does not detect",
// "no emotion recognition". "No consent is asked for" and "cannot opt out of" do not.
const NEGATED_VERB = new RegExp(
  "(?:\\b(?:not|never|cannot|nor)|n't)(?! (?:only|just|merely)\\b)" +
    `(?: (?:be|been|being|ever|currently|actually))?(?: ${words("(?:attempt|try|aim|seek|used|use|using|designed|intended|able|allowed|trained)(?:ed|ing)? to", "capable of")})?` +
    // "does not record, store or detect"
    "(?:(?:,? (?!and\\b)[\\w']+){1,4},? (?:or|nor))?" +
    ` ${words(INFER, "perform\\w*", "us(?:e|es|ed|ing)", "includ\\w*", "offer\\w*", "support\\w*", "contain\\w*", "provid\\w*", "do(?:es|ing)?", "conduct\\w*", "carry out", "employ(?:s|ed|ing)?", "have", "featur\\w*", "appl(?:y|ies|ied)", "for")}` +
    "(?: (?!(?:and|to|that|which|then)\\b)[\\w'/]+){0,4} ?$",
);
// "no features that detect"
const NO_FEATURE = new RegExp(`\\bno (?:features?|functions?|modules?|tools?|parts?|components?) (?:that|to|which|for) ${INFER}(?: [\\w']+){0,4} ?$`);
const NEGATED_NOUN =
  /\b(?:no|without|excluding|excludes?|neither|nor|free of|instead of|rather than|no use of)(?: [\w']+ or)?(?: (?!(?:of|for|from|to|in|on|about|before|and|the)\b)[\w']+){0,2}(?: (?:the|any|or))? ?$/;
// "without any detection of emotions"
const NEGATED_ACT = new RegExp(`\\b(?:no|without|excluding|excludes?)(?: (?:any|automated|automatic|the))? ${INFER} (?:of )?(?:[\\w']+ )?$`);
// "emotions are never analysed", but not "is not used for marketing".
const NEGATED_AFTER =
  /^(?:(?! and\b)[^,]){0,60}?(?:, which)?(?: \w+)? ?\b(?:(?:not|never)|(?:is|are|was|were)n't) (?:be |being )?(?:used|performed|done|analy\w+|detected|recogni\w+|inferred|monitored|tracked|measured|processed|included|supported|enabled|offered|provided|available|part of)\b(?! (?:for|to|in|as|on|by|with|outside|beyond|except|unless)\b)/;
const SWITCHED_OFF = /\b(?:is|are|stays?|remains?|been) (?:permanently |always |fully )?(?:disabled|switched off|turned off)\b(?! (?:by default|when|if|unless|until|for|during|outside|after|at|on)\b)/;

// "Prohibited from using", "helps companies detect prohibited AI such as".
const ABOUT_ITS_ABSENCE = /\b(?:(?:we|it|tool|system|product) avoids?|prohibit\w*|forbid\w*|banned|questions? (?:on|about)|(?:compliance|policy|legal research) (?:checker|tool|assistant|scanner))\b/;
// "We removed employee emotion detection", but not "we removed the limits on" it.
const WE_REMOVED = /(?<!\b(?:if|when|once|until|unless|where) )\bwe (?:have )?(?:permanently )?(?:removed|disabled|switched off|turned off) (?:(?:all|any|the|our) )?(?:(?:employee|staff|worker|student|pupil|candidate)s? )?$/;
const LEFT_OUT = /^(?:(?! and\b)[^,]){0,60}? (?:is|are|has been|have been|was|were) (?:removed|excluded|out of scope|left out|not assessed|not a feature|not one of|(?:strictly |contractually )?(?:forbidden|prohibited|banned|not allowed))\b/;

// Article 5(1)(f) excepts systems intended for medical or safety reasons. Only a
// positively stated purpose counts.
const MEDICAL_OR_SAFETY_REASON = new RegExp(
  "\\b(?:" + words(
    "(?:for|due to|because of) (?:(?:medical|safety|health)(?: (?:and|or) (?:medical|safety))? )(?:reasons?|purposes?)",
    "for medical (?:diagnosis|treatment|therapy)",
    "(?:for|to (?:improve|ensure|protect|increase|enhance)) (?:(?:the|their|workers'?|workplace|employees'?|occupational|drivers'?|patients'?|students'?|health and) ){0,2}safety(?= *(?:$|,|\\)|(?:of|in|at|on)\\b|and health\\b))",
  ) + ")",
);
const REASON_REFUSED = /\b(?:no|not|never|without|rather than|other than|instead of|except|unrelated)\b|n't\b/;
const REASON_REFUSED_AFTER = /\b(?:reasons?|purposes?|safety) (?:(?:do|does|is|are|will) not|(?:do|does|is|are)n't)\b/;

interface EmotionReading {
  wording: string;
  /** Why the people observed are taken to be workers or students, if they are. */
  workOrStudy: { by: "people" | "setting"; words: string } | null;
  medicalOrSafety: boolean;
}

const clausesOf = (lower: string) =>
  lower
    .replace(/’/g, "'")
    .replace(/[-‐‑]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .split(/[.;:!?\n]|\b(?:but|however|although|though|whereas|yet)\b/)
    .map((clause) => clause.replace(NOT_ABOUT_PEOPLE, "").trim());

// "does not use text analysis" says nothing about where the emotions are read.
const WRITTEN_NOT_USED = /\b(?:not|never|n't) (?:use|read|analy[sz]e|process|need|store)\w* [^,]{0,40}/g;

// A camera alone can also watch things, so it needs a group of people with it.
const readsAPerson = (clause: string) =>
  word(BODY).test(clause) ||
  (word("cameras?").test(clause) && word(words(WORKERS_OR_STUDENTS, OTHER_GROUP)).test(clause));

/** The wording in one clause that says emotions are read from a person, or null. */
function recognitionIn(clause: string): string | null {
  const body = readsAPerson(clause);
  const wantedForMood = BIOMETRIC.test(clause) ? words(EMOTION, MOOD) : EMOTION;
  const found = [
    NAMED_ACT, FACIAL_SENTIMENT, PASSIVE, DONE_TO(wantedForMood),
    READS_HOW_THEY_FEEL(), ...(body ? [FEELING_READ(), FEELING_FROM_BODY()] : []),
  ].map((source) => word(source).exec(clause)).find((match) => match !== null);
  if (!found) return null;
  // "Mood tracking questionnaire": a mood counts only when it is read from the body.
  if (/^mood/.test(found[0]) && !BIOMETRIC.test(clause)) return null;

  const named = /\b(?:emotion|affect|mood|sentiment)\w*/.exec(found[0]);
  const at = found.index + (named?.index ?? 0);
  const rest = clause.slice(at);
  if (!body) {
    const isNamed = new RegExp(`^${NAMED_ACT}\\b`).test(rest);
    if (FROM_WRITTEN[0]!.test(rest) || (!isNamed && FROM_WRITTEN[1]!.test(clause.slice(0, at).replace(WRITTEN_NOT_USED, "")))) return null;
    if (!isNamed && DONE_BY_PEOPLE().some((pattern) => pattern.test(clause))) return null;
  }

  // A negation counts from the start of the clause, or from a later new subject.
  const before = clause.slice(0, at).split(/, (?=(?:the|it|this|we|they|our)\b)/).at(-1)!;
  const after = clause.slice(at + (named?.[0].length ?? 0));
  const negated = [NEGATED_VERB, NEGATED_NOUN, NEGATED_ACT, NO_FEATURE, ABOUT_ITS_ABSENCE, WE_REMOVED].some((pattern) => pattern.test(before)) ||
    [NEGATED_AFTER, SWITCHED_OFF, LEFT_OUT].some((pattern) => pattern.test(after));
  return negated ? null : found[0];
}

function statesMedicalOrSafetyReason(clauses: string[]): boolean {
  if (clauses.some((clause) => REASON_REFUSED_AFTER.test(clause))) return false;
  return clauses.some((clause) =>
    clause.split(",").some((part) => {
      const found = MEDICAL_OR_SAFETY_REASON.exec(part);
      return found !== null && !REASON_REFUSED.test(part.slice(0, found.index));
    }),
  );
}

function readEmotionRecognition(lower: string): EmotionReading | null {
  const clauses = clausesOf(lower);
  const recognising = clauses.flatMap((clause) => {
    const wording = recognitionIn(clause);
    return wording ? [{ clause, wording }] : [];
  });
  if (recognising.length === 0) return null;

  const otherGroupNamed = clauses.some((clause) => !NEGATOR.test(clause) && word(OTHER_GROUP).test(clause));
  const links = otherGroupNamed ? PEOPLE_LINKS : [...PEOPLE_LINKS, ...PEOPLE_LINKS_IF_ALONE];
  const firstMatch = (patterns: RegExp[]) => {
    for (const { clause, wording } of recognising) {
      for (const pattern of patterns) {
        const found = pattern.exec(clause);
        if (found) return { wording, words: found[0] };
      }
    }
    return null;
  };
  const people = firstMatch(links);
  const setting = people || otherGroupNamed ? null : firstMatch([SETTING]);
  const match = people ?? setting;

  return {
    wording: match?.wording ?? recognising[0]!.wording,
    workOrStudy: match ? { by: people ? "people" : "setting", words: match.words } : null,
    medicalOrSafety: statesMedicalOrSafetyReason(clauses),
  };
}

const NAMED_PROHIBITED_USES = [
  "emotion recognition workplace", "emotion recognition education",
  "emotion detection employee", "emotion detection student", "emotion monitoring staff",
];

function prohibitedEmotionRecognition(lower: string): string[] {
  const reading = readEmotionRecognition(lower);
  // A description that names the prohibited use in these words is always prohibited.
  const named = NAMED_PROHIBITED_USES.filter((use) => lower.includes(use));
  if (named.length > 0) return named;
  return reading?.workOrStudy && !reading.medicalOrSafety ? [reading.wording, reading.workOrStudy.words] : [];
}

const NAMED_ONLY: EmotionReading = { wording: "", workOrStudy: null, medicalOrSafety: false };

/** What the answer says about Article 5(1)(f) for this reading. */
function emotionNote({ workOrStudy, medicalOrSafety }: EmotionReading, prohibited = false): string {
  if (prohibited && (!workOrStudy || medicalOrSafety)) {
    return ". The description names emotion recognition at work or in education. Article 5(1)(f) excepts systems intended for medical or safety reasons. Confirm who is observed, and why, with legal review.";
  }
  if (!workOrStudy) {
    return ". Article 5(1)(f) prohibits emotion recognition when the persons observed are workers or students, except for medical or safety reasons. This tool could not tell from the wording whether they are, so check who is observed; this needs legal review.";
  }
  if (medicalOrSafety) {
    return ". Not classed as prohibited: Article 5(1)(f) excepts emotion recognition intended for medical or safety reasons, and the description states such a reason. Whether the exception applies needs legal review.";
  }
  const assumed = workOrStudy.by === "people"
    ? `the people observed are workers, job applicants or students ("${workOrStudy.words}")`
    : `the people observed are workers, job applicants or students, assumed from the setting "${workOrStudy.words}" and no other group was recognised in the wording`;
  return `. Matched from the description's wording: ${assumed}. Article 5(1)(f) excepts systems intended for medical or safety reasons, and no such reason was read in the description. Confirm both with legal review.`;
}

const EMOTION_TRANSPARENCY_OBLIGATION = "Deployers inform the people exposed that the system operates (Article 50(3))";

const UNACCEPTABLE_RULES: RiskRule[] = [
  {
    risk_level: "unacceptable",
    // Article 5(1)(c) prohibits social scoring by any provider or deployer,
    // not only public authorities; Article 5(1)(d) is the separate
    // predictive-policing prohibition and does not apply to social scoring.
    category: "Social scoring",
    keywords: ["social scoring", "social credit", "citizen scoring"],
    applicable_articles: ["Article 5(1)(c)"],
    obligations: ["System is prohibited and must not be placed on the market or used"],
    conformity_assessment_needed: false,
    timeline: PROHIBITION_TIMELINE,
  },
  {
    risk_level: "unacceptable",
    // Article 5(1)(d): risk assessments of natural persons to predict the
    // likelihood of a criminal offence based solely on profiling or personality
    // traits. Prohibited, not merely high-risk. The "solely on profiling"
    // condition and the carve-out for assessments supporting a human
    // assessment based on objective, verifiable facts cannot be judged from
    // a short description; the limitations say so.
    category: "Predictive policing of individuals",
    keywords: ["predictive policing", "crime prediction", "predict criminal behaviour", "predict criminal behavior", "predict criminality", "likelihood of committing a crime", "likelihood of committing a criminal offence", "likelihood of offending", "pre-crime"],
    applicable_articles: ["Article 5(1)(d)"],
    obligations: ["System is prohibited when it assesses natural persons to predict criminal offences based solely on profiling or personality traits"],
    conformity_assessment_needed: false,
    timeline: PROHIBITION_TIMELINE,
  },
  {
    risk_level: "unacceptable",
    category: "Subliminal manipulation",
    keywords: ["subliminal manipulation", "subliminal technique", "manipulative ai", "covert manipulation"],
    applicable_articles: ["Article 5(1)(a)"],
    obligations: ["System is prohibited — uses subliminal techniques to distort behavior"],
    conformity_assessment_needed: false,
    timeline: PROHIBITION_TIMELINE,
  },
  {
    risk_level: "unacceptable",
    category: "Exploitation of vulnerabilities",
    keywords: ["exploit vulnerabilities", "exploiting vulnerable", "exploit disability", "exploit age", "exploit children"],
    applicable_articles: ["Article 5(1)(b)"],
    obligations: ["System is prohibited — exploits vulnerabilities of specific groups"],
    conformity_assessment_needed: false,
    timeline: PROHIBITION_TIMELINE,
  },
  {
    risk_level: "unacceptable",
    category: "Real-time remote biometric identification in public spaces",
    keywords: ["real-time remote biometric identification", "real-time biometric", "live facial recognition public", "mass surveillance biometric"],
    applicable_articles: ["Article 5(1)(h)", "Article 5(2)", "Article 5(3)"],
    obligations: ["System is prohibited for law enforcement in publicly accessible spaces (with narrow exceptions)"],
    conformity_assessment_needed: false,
    timeline: PROHIBITION_TIMELINE,
  },
  {
    risk_level: "unacceptable",
    category: "Emotion recognition in workplace/education",
    keywords: [],
    match: prohibitedEmotionRecognition,
    applicable_articles: ["Article 5(1)(f)"],
    obligations: ["System is prohibited — emotion recognition in workplace or educational settings, except where intended for medical or safety reasons"],
    conformity_assessment_needed: false,
    timeline: PROHIBITION_TIMELINE,
  },
];

const HIGH_RISK_RULES: RiskRule[] = [
  {
    risk_level: "high",
    category: "Biometric identification and categorisation",
    keywords: ["biometric", "facial recognition", "fingerprint identification", "biometric categorisation", "remote biometric", "biometric verification"],
    applicable_articles: ["Annex III, Area 1", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Critical infrastructure management",
    keywords: ["critical infrastructure", "energy grid", "water supply", "traffic management", "gas supply", "heating supply", "digital infrastructure management"],
    applicable_articles: ["Annex III, Area 2", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Education and vocational training",
    keywords: ["student assessment", "admission scoring", "exam grading", "educational access", "learning assessment", "student evaluation", "academic scoring"],
    applicable_articles: ["Annex III, Area 3", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Employment, workers management and access to self-employment",
    keywords: ["recruitment", "hiring decision", "cv screening", "employee monitoring", "promotion decision", "termination decision", "job candidate screening", "workforce management ai", "resume screening"],
    applicable_articles: ["Annex III, Area 4", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity", "Inform workers' representatives"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Access to essential private and public services",
    keywords: ["credit scoring", "insurance pricing", "social benefits", "emergency services dispatch", "creditworthiness", "insurance risk assessment", "benefit eligibility"],
    applicable_articles: ["Annex III, Area 5", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Law enforcement",
    keywords: ["recidivism", "evidence assessment", "profiling", "risk assessment criminal", "polygraph ai", "lie detection"],
    applicable_articles: ["Annex III, Area 6", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity", "Fundamental rights impact assessment"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Migration, asylum and border control management",
    keywords: ["visa assessment", "asylum", "border control", "immigration", "migration risk", "travel document verification", "asylum application"],
    applicable_articles: ["Annex III, Area 7", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity", "Fundamental rights impact assessment"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    category: "Administration of justice and democratic processes",
    keywords: ["sentencing", "judicial decision", "legal interpretation", "court ruling", "judicial outcome prediction", "legal fact analysis"],
    applicable_articles: ["Annex III, Area 8", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
  {
    risk_level: "high",
    // Annex III point 1(c). Last, so another matching area is still reported.
    category: "Emotion recognition",
    keywords: [],
    match: (lower) => {
      const reading = readEmotionRecognition(lower);
      return reading ? [reading.wording] : [];
    },
    applicable_articles: ["Annex III, Area 1", "Article 6(2)"],
    obligations: ["Risk management system", "Data governance", "Technical documentation", "Record-keeping", "Transparency", "Human oversight", "Accuracy/robustness/cybersecurity"],
    conformity_assessment_needed: true,
    timeline: HIGH_RISK_ANNEX_III_TIMELINE,
  },
];

const LIMITED_RISK_RULES: RiskRule[] = [
  {
    risk_level: "limited",
    category: "Transparency obligations (AI-generated content / interaction)",
    keywords: ["chatbot", "deepfake", "generated content", "synthetic media", "customer service bot", "virtual assistant", "ai-generated", "text generation", "conversational ai"],
    applicable_articles: ["Article 50"],
    obligations: [
      "Inform users they are interacting with an AI system",
      "Label AI-generated content (text, audio, image, video)",
      "Disclose deepfakes and synthetic media",
    ],
    conformity_assessment_needed: false,
    timeline: TRANSPARENCY_TIMELINE,
  },
];

function matchRule(rule: RiskRule, lower: string): string[] {
  return rule.match ? rule.match(lower) : rule.keywords.filter((kw) => lower.includes(kw.toLowerCase()));
}

function classifySystem(description: string): ClassificationResult {
  const lower = description.toLowerCase();
  const allMatchedKeywords: string[] = [];

  const emotion = readEmotionRecognition(lower);
  // Check unacceptable risk first (highest priority)
  for (const rule of UNACCEPTABLE_RULES) {
    const matched = matchRule(rule, lower);
    if (matched.length > 0) {
      allMatchedKeywords.push(...matched);
      return {
        system_description_summary: description.slice(0, 200),
        risk_level: "unacceptable",
        classification_reason: `Matches prohibited AI practice: ${rule.category}${
          rule.match === prohibitedEmotionRecognition ? emotionNote(emotion ?? NAMED_ONLY, true) : ""
        }`,
        matched_keywords: allMatchedKeywords,
        applicable_articles: rule.applicable_articles,
        obligations: rule.obligations,
        conformity_assessment_needed: rule.conformity_assessment_needed,
        prohibited: true,
        timeline: rule.timeline,
        recommendations: [
          "This system is PROHIBITED under the EU AI Act.",
          "Do not place on the market, put into service, or use this system in the EU.",
          "Consider redesigning the system to avoid prohibited practices.",
          "Consult legal counsel specializing in EU AI regulation.",
        ],
      };
    }
  }

  // Check high risk (Annex III)
  for (const rule of HIGH_RISK_RULES) {
    const matched = matchRule(rule, lower);
    if (matched.length > 0) {
      allMatchedKeywords.push(...matched);
      // Article 50(3) applies to emotion recognition whichever area matched.
      return {
        system_description_summary: description.slice(0, 200),
        risk_level: "high",
        classification_reason: `Falls under high-risk category: ${rule.category}${emotion ? emotionNote(emotion) : ""}`,
        matched_keywords: allMatchedKeywords,
        applicable_articles: emotion ? [...rule.applicable_articles, "Article 50(3)"] : rule.applicable_articles,
        obligations: emotion ? [...rule.obligations, EMOTION_TRANSPARENCY_OBLIGATION] : rule.obligations,
        conformity_assessment_needed: rule.conformity_assessment_needed,
        prohibited: false,
        timeline: emotion ? `${rule.timeline}. ${TRANSPARENCY_TIMELINE} (Article 50(3))` : rule.timeline,
        recommendations: [
          "Register the system in the EU database for high-risk AI systems.",
          "Implement a comprehensive risk management system (Article 9).",
          "Ensure training data quality and governance (Article 10).",
          "Prepare technical documentation (Article 11).",
          "Implement automatic logging/record-keeping (Article 12).",
          "Provide clear instructions for deployers (Article 13).",
          "Design for effective human oversight (Article 14).",
          "Ensure appropriate accuracy, robustness, and cybersecurity (Article 15).",
          "Undergo conformity assessment before placing on the EU market.",
          "Appoint an EU authorized representative if based outside the EU.",
        ],
      };
    }
  }

  // Check limited risk
  for (const rule of LIMITED_RISK_RULES) {
    const matched = matchRule(rule, lower);
    if (matched.length > 0) {
      allMatchedKeywords.push(...matched);
      return {
        system_description_summary: description.slice(0, 200),
        risk_level: "limited",
        classification_reason: `Subject to transparency obligations: ${rule.category}`,
        matched_keywords: allMatchedKeywords,
        applicable_articles: rule.applicable_articles,
        obligations: rule.obligations,
        conformity_assessment_needed: rule.conformity_assessment_needed,
        prohibited: false,
        timeline: rule.timeline,
        recommendations: [
          "Clearly disclose to users that they are interacting with an AI system.",
          "Label any AI-generated or manipulated content appropriately.",
          "Implement transparency measures before the obligation deadline.",
          "Consider voluntary compliance with high-risk obligations for trust-building.",
        ],
      };
    }
  }

  // Default: minimal risk
  return {
    system_description_summary: description.slice(0, 200),
    risk_level: "minimal",
    classification_reason: "No high-risk, limited-risk, or prohibited keywords detected. System appears to fall under minimal risk.",
    matched_keywords: [],
    applicable_articles: ["Article 95 (Codes of conduct for minimal-risk AI)"],
    obligations: [
      "No obligations specific to this risk level under the EU AI Act.",
      "Voluntary codes of conduct encouraged (Article 95).",
    ],
    conformity_assessment_needed: false,
    prohibited: false,
    timeline: "No compliance deadline specific to this risk level, but voluntary codes of conduct may apply.",
    recommendations: [
      "Although not legally required, consider adopting voluntary codes of conduct (Article 95).",
      "Maintain good AI development practices (transparency, fairness, safety).",
      "Monitor regulatory developments — classification may change with delegated acts.",
      "Document your AI system's purpose and functionality for potential future audits.",
    ],
  };
}

registerCapability("eu-ai-act-classify", async (input: CapabilityInput) => {
  const description = (
    (input.description as string) ??
    (input.system_description as string) ??
    (input.task as string) ??
    ""
  ).trim();

  if (!description) {
    throw new Error(
      "'description' or 'system_description' is required. Provide a text description of the AI system to classify.",
    );
  }

  const result = classifySystem(description);

  return {
    output: { ...result },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
});
