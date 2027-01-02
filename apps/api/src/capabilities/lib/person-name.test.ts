import { describe, expect, it } from "vitest";
import { looksLikePersonName } from "./person-name.js";

/** Every person here is invented. The lists below hold first names and surnames apart, and no pair of them means anyone. */
const NAMES: Record<string, [first: string, last: string]> = {
  English: ["James,Mary,John,Patricia,Robert,Jennifer,Michael,Linda", "Smith,Johnson,Williams,Brown,Jones,Walker,Wright,Thompson"],
  Spanish: ["María,José,Carmen,Antonio,Francisco,Javier,Alejandro,Lucía", "García,Fernández,González,Rodríguez,López,Martínez,Sánchez,Pérez"],
  French: ["Marie,Jean,Pierre,Camille,Nicolas,Julien,Sophie,Chloé", "Dubois,Moreau,Lefebvre,Leroy,Roux,Fournier,Girard,Bonnet"],
  German: ["Thomas,Andreas,Sabine,Klaus,Ursula,Stefan,Petra,Jürgen", "Müller,Schmidt,Schneider,Fischer,Weber,Wagner,Becker,Hoffmann"],
  Swedish: ["Anna,Erik,Lars,Karin,Johan,Maria,Gunnar,Björn", "Andersson,Johansson,Nilsson,Lindberg,Bergström,Sjöberg,Öberg,Ström"],
  Italian: ["Giulia,Marco,Francesca,Giuseppe,Alessandro,Chiara,Paolo,Luca", "Rossi,Ferrari,Esposito,Bianchi,Romano,Colombo,Ricci,Greco"],
  Portuguese: ["João,Ana,Pedro,Tiago,Beatriz,Paulo,Gonçalo,Renata", "Silva,Santos,Oliveira,Souza,Pereira,Carvalho,Almeida,Ribeiro"],
  Polish: ["Katarzyna,Piotr,Agnieszka,Krzysztof,Tomasz,Anna,Paweł,Małgorzata", "Nowak,Kowalski,Wiśniewski,Wójcik,Kamiński,Lewandowski,Zieliński,Szymański"],
  Turkish: ["Mehmet,Mustafa,Ayşe,Fatma,Ali,Emre,Hakan,Murat", "Yılmaz,Kaya,Demir,Şahin,Çelik,Yıldız,Öztürk,Aydın"],
  Icelandic: ["Guðrún,Þórður,Sigríður,Ólafur,Kristín,Halldór", "Jónsdóttir,Sigurðsson,Gunnarsdóttir,Einarsson"],
  Dutch: ["Jan,Pieter,Johanna,Maarten,Joost,Anneke,Tim,Lisa", "de Vries,van den Berg,Jansen,Bakker,Visser,Smit,Meijer,Mulder"],
};
/** First names that are also everyday words or places. They are not on the list of first names, so these people are not recognised. */
const EVERYDAY_NAMES = (
  "amber angel april art august austin autumn bill carter chance charity charlotte chase chelsea crystal dakota daisy dallas dawn dean dora drew duke " +
  "earl eden faith florence forest frank gene georgia glen grace grant guy harmony harper heath holly hope hunter iris israel ivy jack jade jasmine jay " +
  "jesus jordan joy june kai lance lane leo lily logan madison major mark mason may mercy miles morgan noah norm olive otto page paris parker pat " +
  "patience pearl penny phil pierce ray reed rich river rob robin rocky rod roman rose ruby rusty santiago savannah scarlett sky stone sue summer sunny " +
  "sydney taylor ted theo trinity victor victoria violet virginia wade warren will willow wren " +
  // Nordic and Turkish ones, everyday words in English or in their own language.
  "akin alp arvo bahar baris bayram bent bilge bora can deniz dilek ege emir esa ester even firat gul gun gunes hilal inci ipek isil kent lilja liv logi " +
  "marten mats melek mete mine nur odd onni onur pal pall per ramazan rune sari satu savas serif sevgi stein stig tamer thor toivo tor tore tuba ufuk " +
  "umut unto veli yagmur yildiz zafer"
).split(" ");
/** Most of a list of 200 ordinary topics written down before the rule was. Of those it refuses, some are further down. */
const TOPICS = (
  "Trondheim|Kristiansand|Annapolis|climate change|opensource|San Francisco|São Paulo|Hurricane Ian|HBO Max|Christian music|Carlsberg|dilemma|infirmary|spotify|artificial intelligence|" +
  "World Cup 2026|renewable energy|Formula 1|electric cars|football|Premier League|Champions League|Eurovision|Berlin|Stockholm|Johannesburg|" +
  "Saint Petersburg|San Diego|San Jose|San Antonio|Santa Monica|Santa Barbara|Los Angeles|New York|Buenos Aires|Rio de Janeiro|Christchurch|Charleston|" +
  "Jamestown|Williamsburg|Louisville|Philadelphia|Alexandria|Petersburg|Martinique|Argentina|Philippines|Hungary|Georgia election|Ukraine|Gaza|" +
  "European Union|Brexit|NATO|United Nations|Supreme Court|White House|election results|inflation|interest rates|housing crisis|stock market|bitcoin|" +
  "ethereum|cryptocurrency|blockchain|machine learning|robotics|cybersecurity|data breach|ransomware|privacy|GDPR|AI Act|typescript|javascript|python|" +
  "rustlang|linux|kubernetes|docker|postgres|github|firefox|mozilla|wikipedia|mastodon|fediverse|microsoft|google|apple|samsung|nokia|ericsson|volvo|" +
  "ikea|tesla|toyota|JPMorgan|Morgan Stanley|Goldman Sachs|Mercedes Benz|Jack Daniels|Ryanair|Lufthansa|Heineken|Guinness|Nickelodeon|Netflix|Disney|" +
  "Star Wars|Batman|Super Mario|Minecraft|Nintendo|Playstation|Oscars 2027|Grammy awards|Sundance|Cannes|jazz|classical music|heavy metal|techno|" +
  "vinyl records|photography|street art|painting|sculpture|poetry|science fiction|book club|gardening|cooking|sourdough|coffee|wine|craft beer|" +
  "vegan recipes|christmas|Christmas market|easter|Halloween|St Patrick's Day|Valentine's Day|Thanksgiving|Mother's Day|Labour Day|Black Friday|" +
  "hurricane season|Hurricane Katrina|Storm Eunice|earthquake|wildfire|flooding|volcano|asteroid|Mars rover|NASA|SpaceX|solar eclipse|northern lights|" +
  "astronomy|biology|quantum computing|mathematics|numeric analysis|generic medicine|pregnancy|vaccines|mental health|Alzheimer's|Parkinson's|diabetes|" +
  "nutrition|marathon|yoga|cycling|Tour de France|chess|tennis|Wimbledon|ice hockey|baseball|basketball|Boston Marathon|public transport|railway"
).split("|");

describe("looksLikePersonName", () => {
  it.each([
    "Anna Testsson", "AnnaTestsson", "anna testsson", "Anna-Maria Testsson", "Jürgen Testmann", "Dr. Testsson", "anna_testsson", "Paul T. Testman",
    "Testsson Anna", "Testsson, Anna", "ANNATESTSSON", "annatestsson", "testssonanna", "the Anna Testsson", "a Testsson named Anna", "about Anna Testsson 1980", "Anna Testsson news", "Testsson Dr",
    "Anna's Testsson", "ＡＮＮＡ ＴＥＳＴＳＳＯＮ", "Anna Testsson school", "Anna and Testsson",
    // The first name is half of an allowed topic, or the surname is a place.
    "Ian Testsson", "Christian Testsson", "Max Testsson", "christiantestsson", "Maria San Juan", "Maria San Francisco", "Anna San Diego", "Hurricane Ian Testsson", "Ian Church", "Christian King",
  ])("reads '%s' as a person", (text) => { expect(looksLikePersonName(text)).toBe(true); });

  it.each(Object.entries(NAMES))("reads %s first names with surnames as people, in both orders and run together", (_, [first, last]) => {
    const pairs = first.split(",").flatMap(f => last.split(",").flatMap(l => [`${f} ${l}`, `${l} ${f}`, ...(f.length >= 4 ? [`${f}${l}`.toLowerCase().replaceAll(" ", "")] : [])]));
    expect(pairs.filter(pair => !looksLikePersonName(pair))).toEqual([]);
  });

  // These were taken for rare names once. Names of four letters are only recognised as a word of their own.
  it.each(["Åsa", "Åke", "Özlem", "Göran", "Håkan", "Gösta", "Solveig", "Torbjörn", "Aage", "Jørgen", "Sigurður", "Päivi", "Jyrki", "Ömer", "Çağlar", "Gülşah", "Ole", "Petter"])(
    "reads the Nordic or Turkish first name %s with a surname as a person", (first) => {
      for (const text of [`${first} Testsson`, `Testsson ${first}`, `${first.toLocaleUpperCase()} TESTSSON`, ...([...first].length >= 5 ? [`${first}testsson`] : [])]) expect(looksLikePersonName(text), text).toBe(true);
    });

  it("lets ordinary topics through, also those that hold a first name", () => {
    expect(TOPICS).toHaveLength(188);
    expect(TOPICS.filter(looksLikePersonName)).toEqual([]);
  });

  it.each([
    "Anna", "the Anna", "The Anna Testsson Foundation", "Anna Testsson Museum", "Paul Testman Partners LLP", "Paris climate deal", "",
    "christmasmarket", "Santiago", "sanfrancisco", "SAO PAULO", "San Francisco startups", "hurricaneian", "JOHANNESBURG", "marketing", "Philippines election", "umbrella", "l'origine",
  ])("does not read '%s' as a person", (text) => { expect(looksLikePersonName(text)).toBe(false); });

  // The tool's limitations, docs/dpia/public-posts-search.md and DQ-61 name these. A change here changes them.
  it("misses first names that are also everyday words, all 176 of them", () => {
    expect(EVERYDAY_NAMES).toHaveLength(176);
    expect(EVERYDAY_NAMES.filter(name => looksLikePersonName(`${name} Testsson`))).toEqual([]);
  });
  it.each([
    ["a surname alone", "Testsson"], ["an initial", "A. Testsson"], ["a first name it does not know", "Xyzzina Testsson"], ["one it does not know, run together", "xyzzinatestsson"],
    ["a surname that is an ordinary word", "Anna Music"], ["digits for letters", "P4ul Testsson"], ["a split name", "An na Testsson"], ["a first name of three letters, run together", "timtestsson"], ["a Nordic or Turkish one of four letters, run together", "aagetestsson"], ["a misspelt name", "Annna Testsson"],
    ["a look-alike letter", "\u0410nna Testsson"], ["another alphabet", "Анна Тестссон"],
  ])("misses %s", (_, text) => { expect(looksLikePersonName(text)).toBe(false); });

  it("also refuses some topics that carry a given name", () => {
    for (const text of ["Harry Potter", "James Bond", "Harley Davidson", "Johnson & Johnson", "Ben & Jerry's", "Dr Pepper", "King Charles coronation", "Testco & Anna", "tommytestfiger"]) expect(looksLikePersonName(text)).toBe(true);
  });
});
