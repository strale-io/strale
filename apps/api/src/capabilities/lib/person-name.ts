/**
 * Does a short text read like one person's name ("Jane Doe", "Doe Jane",
 * "JANEDOE", "the Dr. Okafor")? Used by public-posts-search, which may not be
 * used to look up a private person (DEC-20270101-D).
 *
 * It knows common given names, so it misses rarer ones, a surname alone, an
 * initial before a surname and names in other alphabets than the Latin one.
 * Names that are also everyday words or places (Austin, Paris, Mark, Grace)
 * are left out of the topic check on purpose: they would refuse more stories
 * than people. `mayNamePerson`, used on accounts, counts those too.
 *
 * It also refuses some stories and companies that carry a first name. That is
 * the chosen side to be wrong on, and a refusal is not charged.
 */
const GIVEN_NAMES = new Set((
  "aaron abdul abdullah abigail adam adrian agnes agnieszka ahmed aiden aino aisha alan albert alejandro aleksandr alessandro alex alexander alexandra " +
  "alexandre ali alice alicia alison alvaro amanda amina amir amit amy ana ananya anastasia anders andre andrea andreas andrei andrew angela anil anita " +
  "anna anne anneke annie antoine anton antonio aoife arjun arthur ashley astrid aurelie ayse barbara beatrice beatriz becky ben benjamin benoit " +
  "bernard bernd beth betty bilal birgit birgitta bjarne bjorn bob bobby brandon brenda brian bruce burak caleb camilla camille carl carla carlos " +
  "carmen carol caroline catherine cecilia celine chantal charles chiara chinedu chloe chris christian christina christine christophe christopher " +
  "ciaran claire clara claudia claudio cody connor courtney craig cristina cynthia daniel daniela danielle danny dave david davide debbie deborah " +
  "deepak denis denise dennis diana diego dieter dmitri dmytro donald donna dorothy douglas ebba edith eduardo edward ekaterina eleanor elena elias " +
  "elijah elisa elisabeth elizabeth ella ellen emanuel emil emily emma emre eric erik erika esther ethan etienne eva evelyn fabio fatima fatma federico " +
  "felix fernando fiona francesca francesco francisco franz frederic frederik fredrik freja freya gabor gabriel gareth gary gavin gemma georg george " +
  "gerald gerard gerhard giovanni giulia giuseppe goncalo goran graham greg gregory grzegorz guillaume gunilla gunnar gustav gwen hakan hamza hannah " +
  "hans harold harry haruto hassan heather hector heidi heinz helen helena hendrik henri henrik henry hiroshi hubert hugo hussain hussein ian ibrahim " +
  "ignacio igor imogen ingo ingrid ioana irene isaac isabella isabelle istvan ivan jacob jacqueline jake jakob james jan jane janet jannik jasmin jason " +
  "javier jayden jean jeannie jeff jeffrey jennifer jenny jens jeremy jerry jesper jessica jill jim jimmy jiri joakim joan joanna joao jochen joe johan " +
  "johanna johannes john johnny jonas jonathan joost jorg jorge jose josefin joseph josephine josh joshua juan judith juha jukka julia julian julie " +
  "juliette jurgen justin jutta kaitlyn karen karim karin karl katalin katarina katarzyna kate katherine kathleen kathy katie keith kelly kenji kenneth " +
  "kerstin kevin khalid kim kirsten klaus kristina krzysztof kurt kwame kyle larry lars laszlo laura lauren laurent layla lea leila lena lennart leon " +
  "leonard leonardo leonie liam linda lindsay linnea lisa lisbeth lorenzo lori lothar louis louise luca lucas lucia lucie lucy ludwig luis luisa lukas " +
  "luke maarten magnus mahmoud maja malgorzata malin manfred manuel marcel marcelo marcin marco margaret maria marianne marie marina mario markus " +
  "martha martin martina mary massimo mateusz mathieu mathilde matt matteo matthew matthias matti max megan mehmet melanie melissa michael michel " +
  "michelle miguel mihai mikael mike mikhail mohamed mohammad mohammed monica monika monique moritz morten muhammad murat mustafa nadia nancy natalia " +
  "natalie natasha nathan ngozi niamh nicholas nick nicolas nicole nigel niklas nikolai nils nina nora norbert oksana olaf oleksandr olga oliver olivia " +
  "omar ondrej oscar oskar oyvind pablo pamela paola paolo patricia patrick paul paula pauline paulo pavel pawel pedro pekka peter petra philip " +
  "philippa philippe pierre pieter pietro piotr priya rachel rafael rahul rainer rajesh ralph rania raquel rasmus raul ravi raymond rebecca reinhard " +
  "renata renato rhys ricardo richard robert roberto rodrigo roger roland ronald rudolf ruth ryan sally sam samantha samir samuel sandra sanjay sara " +
  "sarah scott sean sebastian sergei sergey sergio sharon siegfried sigrid silvia simon simone siobhan sofia sofie sophia sophie soren stacy stefan " +
  "stefanie stefano stephanie stephen steve steven stuart sunita suresh susan susanne suzanne sven svetlana sylvia sylvie takeshi tanja tariq tatiana " +
  "teresa theodore theresa thiago thierry thomas tiago tim timothy tina tobias tom tomas tomasz tommy tony tracy trevor tyler ulf ulrich ursula uwe " +
  "valentina valeria vanessa veronica viktor viktoria vincent vladimir volker volodymyr walter wendy werner wilhelm willem william winston wolfgang " +
  "xavier youssef yuki yulia yusuf yves yvonne zachary zainab zdenek zoe zofia zoltan"
).split(" "));

/** First names that are everyday words or places as well. */
const EVERYDAY_NAMES = new Set((
  "amber angel april art august austin autumn bill carter chance charity charlotte chase chelsea crystal dakota daisy dallas dawn dean dora drew duke " +
  "earl eden faith florence forest frank gene georgia glen grace grant guy harmony harper heath holly hope hunter iris israel ivy jack jade jasmine jay " +
  "jesus jordan joy june kai lance lane leo lily logan madison major mark mason may mercy miles morgan noah norm olive otto page paris parker pat " +
  "patience pearl penny phil pierce ray reed rich river rob robin rocky rod roman rose ruby rusty santiago savannah scarlett sky stone sue summer sunny " +
  "sydney taylor ted theo trinity victor victoria violet virginia wade warren will willow wren"
).split(" "));

const TITLES = new Set(["dr", "mr", "mrs", "ms", "miss", "prof", "professor", "sir", "herr", "frau", "monsieur", "madame"]);

/** A name that ends with one of these is a body named after someone: "Jane Goodall Institute". Looser words, such as "news" or "school", are not enough. */
const BODY_WORDS = new Set((
  "ab ag airlines airport association bank brewery company conference corp council festival foundation gallery gmbh hospital hotel inc institute " +
  "insurance laboratory limited llc llp ltd museum observatory orchestra partners partnership pharma plc stadium theatre university"
).split(" "));

/** Words that do not make a text longer than the one name in it. */
const SMALL_WORDS = new Set(["a", "about", "an", "and", "by", "for", "from", "of", "on", "the", "with"]);

/** Everyday words, places and companies that begin or end with a given name: "christmas", "generic". Longer words that begin with one pass as well. */
const NOT_A_RUN_TOGETHER_NAME = (
  "accompagnes adamant adamawa alexandria allmanna alphanumeric annahernd annahme annanstans annapolis annapurna annehmen annexe argentina atmospheric " +
  "badewanne bekanna calgary campagnes carolina cassandra catalan chamaria charleston christchurch christel christen christian christma christus " +
  "clairement claramente condanna craignent craigslist customary denisovan dollars domingo dynamit edwardian enfermaria erkanna esoteric feminin " +
  "filosofi franzos gelatina generic georgetown georgian geschiedenis godkanna hemispheric hungary hysteric isomeric jamestown janeiro janela jeans " +
  "jenseits johannesburg karlek louisiana louisville lucasfilm luister macadam magdalena malinteso mariach mariage marianas mariokart marionette " +
  "martinique maryland matter mattermost mattin mattress monotony montagnes napoleon nickelodeon nickerchen nicknam numeric paulista paulownia " +
  "peterborough petersburg philippin philosophie picknick pregnancy primaria primario primary ravine ravish repugnan ryanair samaria sanantonio " +
  "sandiego sanfrancisco sanjose sanjuan santamaria santiago savanna scholars scottish seance sintomas slimmerik stevenage summary supermario svenska " +
  "sydamerika turmeric viezerik williamsburg"
).split(" ");
/** Given names that too many everyday words end with. */
const NOT_AN_ENDING = new Set(["anders", "ella", "ellen", "eric", "karen", "lars", "nora", "omar", "tina"]);
const LONG_GIVEN_NAMES = [...GIVEN_NAMES].filter(name => name.length >= 4);

/** Letters with their accents taken off, in small letters: "JÜRGEN" gives "jurgen". */
const plain = (word: string) => word.normalize("NFKD").replace(/\p{M}/gu, "").replace(/ø/gi, "o").toLowerCase();

/** The words of a text, with "JaneDoe" read as two and "Jane's" as "jane". */
export function nameWords(text: string): string[] {
  return text
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .replace(/['’]s(?![\p{L}\p{M}])/giu, "")
    .split(/[^\p{L}\p{M}]+/u)
    .map(plain)
    .filter(Boolean);
}

/** "janedoe" or "doejane": a given name with three letters or more before or after it. */
function runsTogether(word: string): boolean {
  if (GIVEN_NAMES.has(word) || NOT_A_RUN_TOGETHER_NAME.some(start => word.startsWith(start))) return false;
  return LONG_GIVEN_NAMES.some(name => word.length >= name.length + 3
    && (word.startsWith(name) || (!NOT_AN_ENDING.has(name) && word.endsWith(name))));
}

/** For a topic. Every word is looked at, so neither their order nor what stands around the name matters. */
export function looksLikePersonName(text: string): boolean {
  const words = nameWords(text).filter(word => !SMALL_WORDS.has(word));
  if (words.length > 1 && BODY_WORDS.has(words[words.length - 1])) return false;
  return words.some(runsTogether) || (words.length > 1 && words.some(word => GIVEN_NAMES.has(word) || TITLES.has(word)));
}

/** For an account, where any sign of a person is enough: one given name alone counts, and so does "Grace". */
export function mayNamePerson(text: string): boolean {
  return nameWords(text).some(word => GIVEN_NAMES.has(word) || EVERYDAY_NAMES.has(word) || TITLES.has(word) || runsTogether(word));
}
