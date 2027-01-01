/**
 * Does a short text read like one person's name ("Jane Doe", "JaneDoe",
 * "Dr. Okafor")? Used by public-posts-search, which may not be used to look up
 * a private person (DEC-20270101-D).
 *
 * It knows common given names only, so it misses rarer ones, a surname alone
 * and a name run together in small letters. Names that are also everyday words
 * or places (Austin, Paris, Mark, Grace) are left out on purpose: they would
 * refuse more stories than people.
 */
const GIVEN_NAMES = new Set((
  "aaron abdul abdullah abigail adam adrian agnes ahmed aisha alan albert alejandro alessandro alex alexander alexandra ali alice alicia alison " +
  "amanda amir amy ana anders andre andrea andreas andrew angela anita anna anne annie anton antonio arthur astrid barbara beatrice ben benjamin " +
  "bernard bernd beth bjorn bob brandon brenda brian bruce camilla carl carla carlos carmen carol caroline catherine cecilia charles " +
  "chloe chris christian christina christine christopher claire claudia craig cristina cynthia daniel daniela danielle david deborah denise dennis diana " +
  "diego dmitri donald donna dorothy douglas edward elena eleanor elias elisabeth elizabeth ella ellen emil emily emma eric erik erika eva fatima " +
  "felix fernando francesca francesco francisco franz fredrik gabriel gareth gary george gerald gerard giovanni giulia giuseppe greg gregory guillaume gunnar " +
  "gustav hannah hans harold hassan heather heidi heinz helen helena henrik henry hugo ian ibrahim igor ingrid irene isabella isabelle ivan jacob " +
  "jacqueline jakob james jan jane janet jason javier jean jeff jeffrey jennifer jeremy jerry jessica joan joanna johan johanna johannes john jonas " +
  "jonathan jorge jose joseph joshua juan judith julia julian julie jurgen justin karen karin karl katarina kate katherine kathleen katie keith kelly " +
  "kenneth kevin khalid klaus kristina kyle larry lars laura lauren laurent leila lena leon leonardo leonie linda lisa louise luca lucas lucia lucy luis " +
  "luisa lukas maja manuel marco margaret maria marie marina mario martha martin martina mary mateusz matthew matthias max megan mehmet melanie melissa " +
  "michael michel michelle miguel mikael mike mohamed mohammad mohammed monica monika muhammad nadia nancy natalia natalie nathan nicholas nicolas nicole " +
  "niklas nikolai nina olga oliver olivia omar oscar oskar pablo pamela patricia patrick paul paula pedro peter petra philip philippe pierre rachel rafael " +
  "ralph raymond rebecca renata ricardo richard robert roberto roger roland ronald ruth ryan samantha samuel sandra sara sarah scott sebastian sergei " +
  "sergio sharon simon simone sofia sophia sophie stefan stefanie stephanie stephen steve steven susan susanne sven sylvia tanja teresa theresa thomas tim " +
  "timothy tom tomas tommy tony ulrich ursula valentina valeria veronica vincent vladimir walter werner william wolfgang yusuf yvonne zoe"
).split(" "));

const TITLES = new Set(["dr", "mr", "mrs", "ms", "miss", "prof", "professor", "sir", "herr", "frau", "monsieur", "madame"]);

/** A name followed by one of these is a body named after someone: "Jane Goodall Institute". */
const BODY_WORDS = new Set((
  "ab ag airlines airport association bank books brewery brothers capital church club co college company conference corp council festival films " +
  "foundation gallery games gmbh group health hospital hotel inc institute insurance international journal lab labs library limited llc llp ltd magazine media " +
  "museum music news observatory orchestra partners partnership pharma plc post press prize publishing records review school society solutions sons " +
  "stadium studio studios team technologies theatre times trust university"
).split(" "));

/** Letters with their accents taken off, in small letters: "JÜRGEN" gives "jurgen". */
const plain = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "").replace(/ø/gi, "o").toLowerCase();

/** The words of a text, with "JaneDoe" read as two. */
export function nameWords(text: string): string[] {
  return text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[^\p{L}\p{M}'’]+/u)
    .filter(Boolean)
    .map(plain);
}

export function looksLikePersonName(text: string): boolean {
  const words = nameWords(text);
  if (words.length < 2 || words.length > 4) return false;
  if (words.some(word => BODY_WORDS.has(word))) return false;
  return TITLES.has(words[0]) || GIVEN_NAMES.has(words[0]);
}
