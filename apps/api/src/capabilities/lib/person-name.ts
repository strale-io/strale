import lists from "./person-name-words.data.json" with { type: "json" };
/**
 * Does a short text read like one person's name ("Jane Doe", "Doe Jane",
 * "JANEDOE", "the Dr. Okafor")? Used by public-posts-search, which may not be
 * used to look up a private person (DEC-20270101-D).
 *
 * A text is read as a person when it holds a common given name or a title and
 * any other word that could be a surname. "Could be a surname" is every word
 * that is not an ordinary English one, so "Hurricane Ian" and "Christian
 * music" pass and "Christian Testsson" does not. An ordinary word that is also
 * a surname, such as "church" or "king", counts as a surname.
 *
 * What it misses: rarer given names, names that are everyday words or places
 * (Austin, Mark, Grace; left out because they would refuse more stories than
 * people), a surname alone or one that is an ordinary word ("Anna Music"),
 * split or misspelt names, "timdoe", digits for letters and other alphabets
 * than the Latin one. It also refuses some stories and
 * companies that carry a given name. That is the chosen side to be wrong on,
 * and a refusal is not charged.
 *
 * The word lists are built by apps/api/scripts/person-name-words.mjs, which
 * names their sources and licences.
 */
const GIVEN_NAMES = new Set((
  "aaron abdul abdullah abigail adam adrian adriana agnes agnieszka ahmed ahmet aiden aino aisha alain alan albert alberto aldo alejandro aleksandr " +
  "aleksandra alessandro alessia alex alexander alexandra alexandre alexey ali alice alicia aline alison alvaro amanda amina amir amit amy ana ananya " +
  "anastasia anders andre andrea andreas andrei andrew andrey andrzej angela angelo anil anita anja anjali anna anne anneke annie anthony antoine " +
  "anton antonio aoife arjun arne arthur ashley astrid aurelie aurelien ayse barbara beatrice beatriz becky ben bengt benjamin benoit berit bernard " +
  "bernd beth betty bilal birgit birgitta bjarne bjorn bob bobby bram brandon brenda brian brigitte bruce bruna bruno burak caleb camilla camille " +
  "carl carla carlos carmen carol caroline catherine cecilia celine chantal charles chiara chinedu chloe chris christian christina christine " +
  "christophe christopher ciaran claire clara claudia claudio cody connor cornelia cornelis courtney craig cristina cynthia daan daniel daniela " +
  "danielle danny dave david davide debbie deborah deepak denis denise dennis diana diane diego dieter dmitri dmitry dmytro dolores domenico dominik " +
  "donald donna dorothy douglas ebba edith eduardo edward ekaterina eleanor elena elias elif elijah elin elisa elisabeth elizabeth ella ellen " +
  "elzbieta emanuel emil emily emine emma emre eric erik erika esther ethan etienne eva evelyn ewa fabian fabio fatima fatma federica federico felix " +
  "femke ferenc fernanda fernando fiona florian francesca francesco francisca francisco franco franz frederic frederik fredrik freja freya gabor " +
  "gabriel gareth gary gavin geir gemma georg george gerald gerard gerhard gerrit giorgio giovanni gisela giulia giuseppe goncalo goran graham greg " +
  "gregory grzegorz guillaume gunilla gunnar gunter gustav gwen hakan hamza hana hannah hanne hans harold harry haruto hasan hassan hatice heather " +
  "hector heidi heike heinz helen helena helga helmut hendrik henri henrik henry hiroshi horst hubert hugo huseyin hussain hussein ian ibrahim ida " +
  "ignacio igor ilaria imogen inger ingo ingrid ioana irene irina iryna isaac isabel isabella isabelle ismail istvan ivan jacob jacqueline jake jakob " +
  "jakub james jan jana jane janet jannik jasmin jason javier jayden jean jeannie jeff jeffrey jennifer jenny jens jeremy jeroen jerry jesper jessica " +
  "jill jim jimmy jiri joakim joan joanna joao jochen joe johan johanna johannes john johnny jonas jonathan joost jorg jorge jose josefin joseph " +
  "josephine josh joshua joyce jozsef juan judith juha jukka julia julian juliana julie julien juliette jurgen justin jutta kaitlyn karen karim karin " +
  "karl kasper katalin katarina katarzyna kate katherine kathleen kathryn kathy katie katrin keith kelly kenji kenneth kerstin kevin khalid kim " +
  "kimberly kirsten kjell klaus knut kristina kristoffer krystyna krzysztof kurt kwame kyle larry lars laszlo laura lauren laurent layla lea leila " +
  "lena lene lennart leon leonard leonardo leonie leticia liam linda lindsay linnea lisa lisbeth lorenzo lori lothar louis louise luca lucas lucia " +
  "lucie lucy ludwig luigi luis luisa luiz lukas luke maarten mads magdalena magnus mahmoud maja malgorzata malin manfred manon manuel marcel marcelo " +
  "marcia marcin marco marcos margaret margareta maria marianne marie marina mario marit markus marta martha martin martina mary maryam massimo " +
  "mateusz mathieu mathilde matt matteo matthew matthias matti mattias max maxime megan mehmet melanie melissa meryem mette michael michal michel " +
  "michele michelle miguel mihai mikael mike mikhail mohamed mohammad mohammed monica monika monique moritz morten muhammad murat mustafa nadia nancy " +
  "natalia natalie natasha nathalie nathan neha ngozi niamh nicholas nick nicolas nicole nigel niklas nikolai nils nina nora norbert nuria oksana " +
  "olaf oleksandr olga oliver olivia olivier olof omar ondrej oscar oskar osman oyvind pablo pamela paola paolo patricia patrick paul paula pauline " +
  "paulo pavel pawel pedro pekka peter petr petra philip philippa philippe pierre pieter pietro pilar piotr pooja priya quentin rachel rafael rahul " +
  "rainer rajesh ralf ralph rania raquel rasmus raul ravi raymond rebecca reinhard renata renate renato rhys ricardo riccardo richard rikke robert " +
  "roberto rodrigo roger roland rolf romain ronald rosa rudolf ruth ryan sabine sally salvatore sam samantha samir samuel sander sandra sandrine " +
  "sanjay sanne sara sarah scott sean sebastian sebastien serena sergei sergey sergio serife sharon shirley siegfried sigrid silje silke silvia simon " +
  "simone siobhan sofia sofie sophia sophie soren stacy stefan stefanie stefano stephane stephanie stephen steve steven stuart sunita suresh susan " +
  "susanne suzanne svein sven svetlana sylvain sylvia sylvie takeshi tanja tariq tatiana teresa theodore theresa thiago thierry thomas thorsten tiago " +
  "tim timothy tina tobias tom tomas tomasz tommy tony torsten tracy trevor tyler ulf ulrich ursula uwe valentina valeria valerie vanessa veronica " +
  "veronique vijay viktor viktoria vincent vincenzo vladimir volker volodymyr walter wendy werner wilhelm wilhelmina willem william winston wolfgang " +
  "xavier yasmin youssef yuki yulia yusuf yves yvonne zachary zahra zainab zdenek zehra zeynep zoe zofia zoltan"
).split(" "));

const TITLES = new Set(["dr", "mr", "mrs", "ms", "miss", "prof", "professor", "sir", "herr", "frau", "monsieur", "madame"]);

/** A name that ends with one of these is a body named after someone: "Jane Goodall Institute". Looser words, such as "news" or "school", are not enough. */
const BODY_WORDS = new Set((
  "ab ag airlines airport association bank brewery company conference corp council festival foundation gallery gmbh hospital hotel inc institute " +
  "insurance laboratory limited llc llp ltd museum observatory orchestra partners partnership pharma plc stadium theatre university"
).split(" "));

/** Words that do not make a text longer than the one name in it. */
const SMALL_WORDS = new Set(["a", "about", "an", "and", "by", "for", "from", "of", "on", "the", "with"]);

/** Ordinary English words, without those that many people have for a surname. */
const ORDINARY_WORDS = new Set(lists.ordinary.join(" ").split(" "));
/** Words and places in several languages that begin or end with a given name: "dilemma", "christmas", "geschiedenis". */
const WHOLE_WORDS = new Set(lists.whole.join(" ").split(" "));
/** What stands before a given name in the name of a place or a day: "San Francisco", "St Patrick's Day". */
const SAINT = new Set(["saint", "san", "santa", "santo", "sao", "st"]);
/** Other places and companies of two words or more that hold a given name, but do not begin with one: "rio de janeiro", "hbo max". */
const PLACES = new Set(lists.places);
const LONGEST_PLACE = Math.max(...lists.places.map(place => place.split(" ").length));
const LONG_GIVEN_NAMES = [...GIVEN_NAMES].filter(name => name.length >= 4);
/** "Carlsberg", "Jamestown", "Annapolis": what stands after a given name in the name of a town. "Annaberg" has no s and can be a person. */
const TOWN_ENDING = /^(?:s(?:berg|borg|burg|burgh|dorf|hafen|hamn)|s?(?:town|ville|polis))$/;

/** Letters with their accents taken off, in small letters: "JÜRGEN" gives "jurgen", and "Paweł" gives "pawel". */
const plain = (word: string) => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ø/g, "o").replace(/ł/g, "l").replace(/ı/g, "i");

/** The words of a text, with "JaneDoe" read as two and "Jane's" as "jane". */
export function nameWords(text: string): string[] {
  return text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/['’]s(?![\p{L}\p{M}])/giu, "")
    .split(/[^\p{L}\p{M}]+/u)
    .map(plain)
    .filter(Boolean);
}

/** "christmasmarket": two whole words written as one. */
const isTwoWords = (word: string) => [...word].some((_, at) =>
  [word.slice(0, at), word.slice(at)].every(part => part.length >= 3 && (ORDINARY_WORDS.has(part) || WHOLE_WORDS.has(part))));

/** "janedoe" or "doejane": a given name with three letters or more before or after it that could be a surname. */
function runsTogether(word: string): boolean {
  if (GIVEN_NAMES.has(word) || ORDINARY_WORDS.has(word) || WHOLE_WORDS.has(word)) return false;
  const rests = LONG_GIVEN_NAMES.flatMap(name => [
    ...(word.startsWith(name) ? [word.slice(name.length)] : []),
    ...(word.endsWith(name) ? [word.slice(0, -name.length)] : []),
  ]);
  return rests.some(rest => rest.length >= 3 && !(rest.length >= 5 && ORDINARY_WORDS.has(rest)) && !TOWN_ENDING.test(rest)) && !isTwoWords(word);
}

/** The words without the places and companies among them: "san francisco startups" gives "startups". */
function withoutPlaces(words: string[]): string[] {
  const kept: string[] = [];
  for (let at = 0; at < words.length;) {
    let length = Math.min(LONGEST_PLACE, words.length - at);
    while (length > 1 && !PLACES.has(words.slice(at, at + length).join(" "))) length--;
    if (length < 2 && SAINT.has(words[at]) && GIVEN_NAMES.has(words[at + 1])) length = 2;
    if (length < 2) kept.push(words[at]);
    at += Math.max(length, 1);
  }
  return kept;
}

/** Every word is looked at, so neither their order nor what stands around the name matters. */
export function looksLikePersonName(text: string): boolean {
  const all = nameWords(text);
  const words = withoutPlaces(all).filter(word => !SMALL_WORDS.has(word));
  if (words.length > 1 && BODY_WORDS.has(words[words.length - 1])) return false;
  if (words.some(runsTogether)) return true;
  const others = words.filter(word => !GIVEN_NAMES.has(word) && !TITLES.has(word));
  const names = words.length - others.length;
  if (names === 0) return false;
  // "Maria San Juan": once a given name stands beside it, a place is a surname.
  return names > 1 || withoutPlaces(all).length < all.length || others.some(word => !ORDINARY_WORDS.has(word));
}
