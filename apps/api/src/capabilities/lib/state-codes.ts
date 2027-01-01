/**
 * Two letters after a city that can be a US state or a country: "Boulder, CO"
 * is Colorado and "Cali, CO" is Colombia. Here are the cities job boards write
 * with such a code, and the country each means. A city that is not here leaves
 * the country open, whichever reading is more common. So do a few codes of
 * states that no country has, where a foreign region uses the same letters.
 */
const US: Record<string, string> = {
  AL: "birmingham|huntsville|mobile|montgomery|tuscaloosa|auburn|madison|hoover|decatur|dothan",
  AR: "little rock|fayetteville|bentonville|rogers|springdale|fort smith|jonesboro|conway|lowell",
  AZ: "phoenix|tucson|scottsdale|tempe|mesa|chandler|gilbert|glendale|flagstaff|peoria|surprise|goodyear|yuma|prescott|casa grande",
  CA: "los angeles|san francisco|south san francisco|san diego|san jose|sacramento|oakland|berkeley|palo alto|east palo alto|mountain view|menlo park|redwood city|san mateo|sunnyvale|santa clara|cupertino|fremont|hayward|milpitas|campbell|los gatos|foster city|burlingame|san bruno|brisbane|emeryville|alameda|san carlos|belmont|pleasanton|livermore|dublin|san ramon|walnut creek|concord|richmond|novato|san rafael|petaluma|santa rosa|napa|santa cruz|monterey|salinas|san leandro|union city|newark|stockton|modesto|fresno|bakersfield|santa monica|culver city|el segundo|hawthorne|torrance|long beach|pasadena|glendale|burbank|beverly hills|west hollywood|hollywood|venice|playa vista|inglewood|gardena|carson|irvine|costa mesa|newport beach|huntington beach|santa ana|anaheim|tustin|orange|fullerton|lake forest|aliso viejo|laguna beach|san clemente|carlsbad|oceanside|vista|encinitas|la jolla|poway|chula vista|escondido|riverside|ontario|rancho cucamonga|san bernardino|santa barbara|goleta|ventura|oxnard|camarillo|thousand oaks|westlake village|calabasas|simi valley|valencia|santa clarita|palmdale|lancaster|mojave|san luis obispo|davis|folsom|roseville|rocklin|chico|redding|stanford|half moon bay|marina del rey|van nuys|chatsworth|northridge|sherman oaks|studio city|woodland hills|vernon|compton|downey|cerritos|pomona|visalia|merced|tracy|manteca|vacaville|fairfield|vallejo|san francisco bay",
  CO: "denver|boulder|colorado springs|fort collins|aurora|lakewood|golden|broomfield|louisville|lafayette|longmont|loveland|greeley|westminster|arvada|thornton|englewood|centennial|littleton|greenwood village|lone tree|highlands ranch|parker|castle rock|pueblo|grand junction|durango|vail|aspen|steamboat springs",
  DE: "wilmington|newark|dover|middletown|new castle|lewes|rehoboth beach|bear|claymont|hockessin",
  GA: "atlanta|athens|rome|savannah|augusta|columbus|macon|alpharetta|roswell|marietta|sandy springs|norcross|duluth|decatur|smyrna|kennesaw|peachtree city|peachtree corners|lawrenceville|johns creek|dunwoody|cumming|suwanee|gainesville|dalton|valdosta|warner robins",
  ID: "boise|meridian|nampa|idaho falls|coeur d'alene|pocatello|twin falls|post falls|sandpoint|moscow|ketchum|sun valley|eagle|caldwell",
  IL: "chicago|evanston|naperville|schaumburg|oak brook|rosemont|deerfield|northbrook|lake forest|libertyville|skokie|aurora|joliet|rockford|peoria|springfield|champaign|urbana|urbana-champaign|champaign-urbana|bloomington|normal|moline|elgin|lisle|downers grove|itasca|lombard|bolingbrook|des plaines|glenview|wheeling|vernon hills|buffalo grove|arlington heights|elk grove village|oak park|cicero|decatur|north chicago|lake zurich|hoffman estates|westmont|oakbrook terrace",
  IN: "indianapolis|fort wayne|bloomington|south bend|evansville|carmel|fishers|west lafayette|lafayette|muncie|columbus|terre haute|gary|noblesville|elkhart|warsaw|kokomo|plainfield|greenwood|jeffersonville",
  KY: "louisville|lexington|covington|bowling green|florence|hebron|erlanger|owensboro|frankfort|georgetown|paducah",
  LA: "new orleans|baton rouge|lafayette|shreveport|metairie|lake charles|monroe|covington|mandeville|bossier city",
  MA: "boston|cambridge|somerville|waltham|watertown|lexington|burlington|woburn|newton|quincy|brookline|framingham|natick|needham|bedford|billerica|marlborough|worcester|lowell|andover|north andover|wilmington|springfield|amherst|canton|norwood|wellesley|medford|malden|chelsea|salem|beverly|danvers|peabody|lynn|westborough|northborough|hopkinton|milford|acton|concord|maynard|sudbury|westford|chelmsford|littleton|devens|foxborough|braintree|plymouth|new bedford|fall river|northampton|holyoke|pittsfield|dedham|weston|lawrence|haverhill|gloucester|hudson|taunton|mansfield|tewksbury|charlestown|east boston|allston|brighton",
  MD: "baltimore|bethesda|rockville|silver spring|gaithersburg|columbia|annapolis|college park|frederick|germantown|hunt valley|towson|laurel|greenbelt|beltsville|fort meade|annapolis junction|hanover|aberdeen|chevy chase|potomac|owings mills|linthicum|linthicum heights|lexington park|patuxent river|california|hagerstown|salisbury|bowie|largo|landover|national harbor|elkridge|jessup|timonium",
  ME: "portland|south portland|bangor|augusta|lewiston|scarborough|westbrook|brunswick|bar harbor|biddeford|saco|kennebunk",
  MN: "minneapolis|st. paul|saint paul|st paul|minneapolis-st. paul|minneapolis/st. paul|bloomington|eden prairie|minnetonka|plymouth|rochester|duluth|edina|eagan|st. louis park|golden valley|maple grove|brooklyn park|burnsville|woodbury|mankato|st. cloud|hopkins|arden hills|shakopee",
  MO: "st. louis|saint louis|st louis|kansas city|springfield|columbia|jefferson city|chesterfield|clayton|st. charles|independence|lee's summit|creve coeur|north kansas city|maryland heights|hazelwood|joplin|cuba",
  MS: "jackson|gulfport|biloxi|hattiesburg|oxford|starkville|tupelo|stennis space center|olive branch|southaven|ridgeland",
  MT: "bozeman|missoula|billings|helena|whitefish|kalispell|great falls|butte|big sky",
  NC: "charlotte|raleigh|durham|research triangle park|rtp|raleigh-durham|raleigh/durham|chapel hill|cary|morrisville|greensboro|winston-salem|asheville|wilmington|high point|fayetteville|huntersville|mooresville|concord|apex|holly springs|hickory|gastonia|boone|burlington|greenville|kannapolis",
  NE: "omaha|lincoln|papillion|la vista|bellevue|kearney|grand island",
  PA: "philadelphia|pittsburgh|king of prussia|malvern|conshohocken|west conshohocken|wayne|radnor|exton|west chester|horsham|blue bell|fort washington|plymouth meeting|harrisburg|lancaster|allentown|bethlehem|erie|scranton|wilkes-barre|reading|york|state college|cranberry township|canonsburg|newtown|bensalem|media|bryn mawr|collegeville|spring house|lehigh valley|hershey|mechanicsburg|bristol|levittown|doylestown|moon township",
  SC: "charleston|north charleston|greenville|columbia|spartanburg|mount pleasant|myrtle beach|rock hill|fort mill|hilton head|hilton head island|summerville|greer|clemson|anderson",
  SD: "sioux falls|rapid city|brookings|aberdeen|vermillion|watertown",
  TN: "nashville|memphis|knoxville|chattanooga|franklin|brentwood|murfreesboro|clarksville|oak ridge|smyrna|lebanon|jackson|johnson city|kingsport|gallatin|hendersonville|la vergne|mount juliet|cleveland",
  VA: "arlington|alexandria|mclean|mc lean|tysons|tysons corner|reston|herndon|chantilly|vienna|fairfax|ashburn|sterling|dulles|leesburg|manassas|springfield|falls church|richmond|norfolk|virginia beach|chesapeake|newport news|hampton|charlottesville|blacksburg|roanoke|lynchburg|fredericksburg|quantico|dahlgren|suffolk|williamsburg|fort belvoir|glen allen|harrisonburg|stafford|portsmouth|rosslyn|crystal city|centreville|bristow|culpeper|winchester",
};

const ABROAD: Record<string, Record<string, string>> = {
  AL: { AL: "durres|vlore|shkoder|elbasan" },
  AR: { AR: "cordoba|rosario|mendoza|la plata|tucuman|mar del plata|salta|bahia blanca|tandil|caba|ciudad de buenos aires|santa fe" },
  CA: { CA: "mississauga|kitchener|waterloo|quebec city|quebec|winnipeg|edmonton|halifax|markham|burnaby|laval|brampton|saskatoon|kelowna|guelph|surrey" },
  CO: { CO: "cali|cartagena|barranquilla|bucaramanga|pereira|manizales|envigado|medellin" },
  DE: { DE: "bremen|dortmund|essen|duisburg|hannover|hanover|nuremberg|nurnberg|dresden|bonn|munster|karlsruhe|mannheim|augsburg|wiesbaden|potsdam|heidelberg|darmstadt|freiburg|aachen|kiel|mainz|kassel|ulm|ingolstadt|regensburg|wolfsburg|jena|rostock|erlangen|walldorf|garching|bielefeld|bochum|wuppertal|magdeburg|chemnitz|paderborn|osnabruck|braunschweig|heilbronn" },
  GA: { GA: "port-gentil|franceville" },
  ID: { ID: "bali|denpasar|bandung|surabaya|yogyakarta|medan|semarang|makassar|tangerang|south tangerang|bekasi|depok|batam|malang|bogor|south jakarta|jakarta selatan" },
  IL: { IL: "tel aviv|tel-aviv|tel aviv-yafo|haifa|herzliya|herzliya pituach|netanya|ramat gan|ramat-gan|petah tikva|petach tikva|ra'anana|raanana|rehovot|be'er sheva|beer sheva|yokneam|yokne'am|hod hasharon|kfar saba|kfar sava|rishon lezion|rishon le zion|caesarea|givatayim|bnei brak|holon|ness ziona|or yehuda|rosh haayin|rosh ha'ayin|modi'in|modiin|lod|airport city|ashdod|nazareth|migdal haemek|eilat|yavne" },
  IN: { IN: "bangalore|bengaluru|mumbai|navi mumbai|delhi|gurgaon|gurugram|hyderabad|chennai|pune|noida|greater noida|kolkata|ahmedabad|jaipur|kochi|cochin|coimbatore|indore|chandigarh|mohali|thiruvananthapuram|trivandrum|nagpur|lucknow|bhubaneswar|visakhapatnam|vadodara|surat|thane|mysore|mysuru|goa|faridabad|ghaziabad|nashik|madurai|vijayawada|mangalore" },
  KY: { KY: "george town" },
  MA: { MA: "casablanca|marrakesh|marrakech|tangier|tanger|fes|fez|agadir|meknes|oujda|kenitra|tetouan|sale" },
  MD: { MD: "balti|tiraspol" },
  ME: { ME: "budva|niksic|bar|kotor|tivat|herceg novi" },
  MN: { MN: "darkhan|erdenet" },
  MT: { MT: "sliema|st julian's|st. julian's|saint julian's|st julians|san giljan|gzira|birkirkara|mosta|msida|qormi|swieqi|ta' xbiex|naxxar|st. paul's bay|san gwann|mriehel|attard|pieta|floriana|marsa|zebbug" },
  NE: { NE: "zinder|maradi" },
  PA: { PA: "panama|ciudad de panama" },
  TN: { TN: "sfax|sousse|monastir|ariana|nabeul|bizerte|gabes|la marsa|les berges du lac" },
  WA: { AU: "perth|fremantle|joondalup|karratha|kalgoorlie|bunbury|port hedland" },
  MI: { IT: "milano" },
  SK: { CA: "saskatoon|regina|moose jaw|prince albert" },
  NL: { CA: "st. john's|st john's|saint john's|corner brook|mount pearl" },
};

const BY_CODE = new Map<string, string>();
for (const [code, names] of Object.entries(US)) for (const name of names.split("|")) BY_CODE.set(`${name}, ${code}`, "US");
for (const [code, countries] of Object.entries(ABROAD)) {
  for (const [country, names] of Object.entries(countries)) for (const name of names.split("|")) BY_CODE.set(`${name}, ${code}`, country);
}

/** The country a city written with this code is in ("cali", "CO"), or null when the pair is not known. `city` is lower case without accents. */
export const countryOfCityAndCode = (city: string, code: string): string | null => BY_CODE.get(`${city}, ${code}`) ?? null;

/** Cities of the country Georgia, which is spelled as the US state is. */
export const GEORGIAN_CITIES = new Set(["tbilisi", "batumi", "kutaisi", "rustavi", "zugdidi", "gori", "poti", "telavi"]);
