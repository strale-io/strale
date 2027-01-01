/**
 * Which search results search-and-read does not open, decided from the address
 * alone (DEC-20261023-A, never lane): news and magazines, because their
 * articles are not ours to sell as content; social networks and people search,
 * because they hold data about people; known company databases; sites whose
 * terms restrict automated collection, as far as they are listed; archives and
 * other services that hand out copies of pages, because a copy would get
 * around the original site's own rules.
 *
 * Sites that forbid automated access are in lib/tos-blocklist.ts and are
 * refused there, and here under their other countries' domains. None of the
 * lists here can be complete. lib/page-text.ts also reads what a page says
 * about itself; a news page on a site not listed here, with an ordinary address
 * and no news marks, is read. When in doubt these rules do not read: a
 * company's own page under /news/ is left out too.
 */
import { getDomainWithoutSuffix } from "tldts";
import { findProhibitedTarget } from "../../lib/tos-blocklist.js";

export type SkipReason = "news_or_magazine" | "social_or_people_page" | "site_not_allowed" | "login_or_paywall" | "not_a_web_page";

/**
 * `example.com` stands for that domain and its subdomains. `example.*` stands
 * for the name under every country's domain, such as example.co.uk. Names that
 * are short or ordinary words, and so belong to other companies elsewhere, are
 * listed by exact domain only: elle, wired, people, bild, dnb (a bank in
 * Norway), newyorker (a clothes shop in Germany), kompass (maps in Germany).
 * Those can be missed under a country's domain that is not listed.
 */
const hosts = (list: string) => new Set(list.trim().split(/\s+/));

const NEWS_HOSTS = hosts(`
  reuters.* apnews.* afp.com bloomberg.* ft.com wsj.com barrons.com marketwatch.* economist.com cnbc.* cnn.* cnnbrasil.* foxnews.com
  nbcnews.com cbsnews.com abcnews.go.com msnbc.com npr.org pbs.org c-span.org politico.com politico.eu axios.com thehill.com vox.com
  slate.com salon.com huffpost.* huffingtonpost.* buzzfeed.* buzzfeednews.com vice.com theintercept.com propublica.org
  motherjones.com thenation.com
  nationalreview.com washingtonpost.* usatoday.* bostonglobe.com sfgate.com sfchronicle.com chron.com nypost.com nydailynews.com
  newsday.com thedailybeast.com businessinsider.* insider.com forbes.* fortune.com time.com newsweek.com theatlantic.*
  newyorker.com vanityfair.* vogue.* gq.com gq.co.za gq.com.au gq.com.mx gq-magazin.de gqitalia.it gqindia.com esquire.com elle.com
  elle.fr elle.de elle.se elle.no elle.be elle.pl elle.ro elle.hu elle.rs elle.hr elle.gr elle.bg elle.in elle.vn elle.com.au
  elle.co.za elle.com.hk elle.com.tw cosmopolitan.com cosmopolitan.de cosmopolitan.fr cosmopolitan.nl cosmopolitan.in people.com
  rollingstone.* variety.com
  hollywoodreporter.* deadline.com billboard.com pitchfork.com nationalgeographic.* smithsonianmag.com scientificamerican.com
  newscientist.* popsci.com wired.com wired.co.uk wired.it wired.jp wired.me theverge.com arstechnica.* techcrunch.* engadget.*
  gizmodo.* mashable.* zdnet.*
  cnet.com cnet.de cnetfrance.fr pcmag.* venturebeat.com theregister.com theregister.co.uk 404media.co semafor.com puck.news
  fastcompany.com inc.com entrepreneur.com hbr.org qz.com theconversation.com tomshardware.* 9to5mac.com
  thelocal.com thelocal.se thelocal.no thelocal.dk thelocal.de thelocal.at thelocal.ch thelocal.fr thelocal.es thelocal.it
  foreignpolicy.com foreignaffairs.com quantamagazine.org sports.yahoo.com finance.yahoo.com news.yahoo.com www.yahoo.com espn.* si.com
  theathletic.com bleacherreport.* msn.com apple.news flipboard.com seekingalpha.com investors.com coindesk.* cointelegraph.*
  bbc.com bbc.co.uk bbc.in theguardian.* independent.co.uk dailymail.* guardian.co.uk mirror.co.uk thesun.co.uk thesun.ie
  the-sun.com express.co.uk standard.co.uk metro.co.uk
  sky.com itv.com channel4.com spectator.co.uk newstatesman.com cityam.com thetimes.com thetimes.co.uk rte.ie independent.ie
  irishexaminer.com scotsman.com cbc.ca ctvnews.ca globalnews.ca theglobeandmail.com nationalpost.com thestar.com macleans.ca
  abc.net.au smh.com.au theage.com.au afr.com theaustralian.com.au stuff.co.nz nzherald.co.nz rnz.co.nz
  thehindu.com indianexpress.com ndtv.com livemint.com scroll.in thewire.in dawn.com scmp.com straitstimes.com channelnewsasia.com
  bangkokpost.com japantimes.co.jp nikkei.* asahi.com mainichi.jp yomiuri.co.jp nhk.or.jp kyodonews.net chosun.com joongang.co.kr
  hani.co.kr donga.com yna.co.kr xinhuanet.com people.com.cn chinadaily.com.cn globaltimes.cn caixin.com sina.com.cn sohu.com 163.com
  aljazeera.* arabnews.com haaretz.* jpost.com ynet.co.il news24.com dailymaverick.co.za mg.co.za
  allafrica.com nation.africa punchng.com
  spiegel.de bild.de welt.de zeit.de faz.net sueddeutsche.de stern.de focus.de handelsblatt.* tagesschau.de zdf.de ard.de dw.com
  taz.de n-tv.de heise.de golem.de tagesspiegel.de wiwo.de manager-magazin.de t3n.de nzz.ch tagesanzeiger.ch 20min.ch blick.ch srf.ch
  derstandard.at orf.at diepresse.com kurier.at krone.at
  lemonde.* lefigaro.* liberation.fr leparisien.fr lesechos.fr mediapart.fr francetvinfo.fr franceinfo.fr france24.com rfi.fr bfmtv.com
  20minutes.fr lexpress.fr lepoint.fr nouvelobs.com ouest-france.fr lequipe.fr humanite.fr la-croix.com rtbf.be lesoir.be lalibre.be
  standaard.be demorgen.be hln.be vrt.be nieuwsblad.be nos.nl nrc.nl volkskrant.nl telegraaf.nl ad.nl trouw.nl nu.nl fd.nl parool.nl
  elpais.* elmundo.es abc.es lavanguardia.com elconfidencial.com eldiario.es 20minutos.es rtve.es expansion.com marca.com as.com
  publico.pt expresso.pt observador.pt jn.pt dn.pt globo.com uol.com.br folha.com.br estadao.com.br abril.com.br clarin.com
  lanacion.com.ar infobae.com pagina12.com.ar eluniversal.com.mx milenio.com reforma.com jornada.com.mx eltiempo.com elespectador.com
  emol.com latercera.com elcomercio.pe
  repubblica.it corriere.it lastampa.it ilsole24ore.com ansa.it ilfattoquotidiano.it ilgiornale.it rainews.it gazzetta.it
  dn.se svd.se aftonbladet.se expressen.se gp.se sydsvenskan.se svt.se sverigesradio.se di.se tv4.se tt.se nyteknik.se omni.se breakit.se
  vg.no aftenposten.no dagbladet.no nrk.no e24.no dn.no tv2.no nettavisen.no bt.no
  dr.dk politiken.dk berlingske.dk jyllands-posten.dk borsen.dk ekstrabladet.dk bt.dk tv2.dk information.dk
  hs.fi yle.fi is.fi iltalehti.fi mtvuutiset.fi kauppalehti.fi hbl.fi mbl.is visir.is ruv.is
  wyborcza.pl gazeta.pl onet.pl wp.pl rp.pl tvn24.pl interia.pl idnes.cz novinky.cz seznamzpravy.cz ihned.cz ceskatelevize.cz sme.sk
  dennikn.sk index.hu telex.hu 444.hu hvg.hu digi24.ro hotnews.ro adevarul.ro dnevnik.bg 24sata.hr jutarnji.hr delo.si postimees.ee
  err.ee delfi.ee delfi.lv delfi.lt lsm.lv lrt.lt 15min.lt kathimerini.gr ekathimerini.com tovima.gr hurriyet.com.tr hurriyetdailynews.com
  sabah.com.tr milliyet.com.tr cumhuriyet.com.tr kommersant.ru rbc.ru ria.ru tass.ru tass.com lenta.ru rt.com themoscowtimes.com meduza.io
  pravda.com.ua ukrinform.net kyivindependent.com euronews.com euractiv.*
  substack.com medium.com
`);
/** Parts of a host's own name that newspapers and news services use. */
const NEWS_NAME = /news(?!letter)|(?:times|herald|gazette|tribune|telegraph|chronicle|magazine|zeitung|tidning|tidningen|tidende|dagblad|dagbladet|gazeta|gazzetta|periodico|corriere|nachrichten|nyheter|noticias|notizie|nieuws|uutiset)$/;
/** A folder in the address that holds news on almost any site. */
const NEWS_PATH = /\/(?:news|nyheter|nyhet|nieuws|nachrichten|actualites?|noticias?|notizie|notizia|noticia|uutiset|breaking-news|magazine)(?:\/|$)/;

const SOCIAL_AND_PEOPLE_HOSTS = hosts(`
  tiktok.* threads.net threads.com snapchat.* pinterest.* tumblr.* bsky.app mastodon.social mastodon.online truthsocial.com gab.com parler.com
  vk.com vkontakte.* ok.ru weibo.* xiaohongshu.com douyin.com xing.com xing.de xing.to viadeo.* quora.* youtube.* youtu.be twitch.* discord.com
  discord.gg t.me telegram.me whatsapp.* line.me nextdoor.com nextdoor.co.uk nextdoor.de nextdoor.fr nextdoor.nl nextdoor.es
  nextdoor.it nextdoor.com.au meetup.com myspace.* flickr.* onlyfans.* tinder.com badoo.* okcupid.*
  about.me linktr.ee gravatar.com
  fb.com fb.me fb.watch instagr.am lnkd.in t.co pin.it
  spokeo.com whitepages.* beenverified.com truepeoplesearch.* fastpeoplesearch.com intelius.com mylife.com peoplefinders.com
  peoplefinder.com radaris.* peekyou.com pipl.com thatsthem.com nuwber.com clustrmaps.com familytreenow.com instantcheckmate.com
  truthfinder.com ussearch.com zabasearch.com usphonebook.com searchpeoplefree.com cyberbackgroundchecks.com publicrecords.com
  classmates.com ancestry.* myheritage.* geni.com 192.com ukphonebook.com pagesjaunes.fr pagesblanches.fr dastelefonbuch.de
  yasni.* 11880.com paginebianche.it paginasblancas.es
  ratsit.* merinfo.* mrkoll.* hitta.se eniro.* birthday.se upplysning.se krak.dk degulesider.dk 118.dk gulesider.no 1881.no 180.no
  zoominfo.* rocketreach.* apollo.io signalhire.com contactout.com lusha.com theorg.com
`);

const COMPANY_DATABASE_HOSTS = hosts(`
  northdata.* opencorporates.* endole.* companycheck.co.uk hoovers.com cbinsights.* tracxn.* bolagsfakta.*
  largestcompanies.*
  dnb.com dnb.co.uk dnb.co.in crunchbase.* pitchbook.* kompany.com creditsafe.* bisnode.* proff.se proff.no proff.dk proff.fi bizapedia.com
  corporationwiki.* kompass.com owler.com societe.com pappers.* infogreffe.fr firmenwissen.* implisense.* empresite.eleconomista.es einforma.*
`);
/** Sites of lib/tos-blocklist.ts, which names one domain of each, under their other countries' domains. */
const BLOCKLISTED_BRANDS = hosts("allabolag.* facebook.* glassdoor.* instagram.* linkedin.* reddit.* trustpilot.* twitter.*");
/**
 * Hacker News: the site's terms restrict automated collection. They cover
 * ycombinator.com with all its subdomains. The "hn" search on algolia.com shows
 * the same posts. It is matched by its parts, because vendor-terms.test.ts takes
 * a supplier's full host name in code for a call to it, and nothing is called here.
 */
const TERMS_HOSTS = hosts("ycombinator.com");
const isHackerNewsSearch = (host: string, brand: string | null) => brand === "algolia" && host.startsWith("hn.");

/**
 * Archives, paywall removers, caches and translators: they hold copies of
 * pages, also of the news and closed pages that are not read. jina.ai is listed
 * whole, for the page reader on one of its subdomains.
 */
const COPY_HOSTS = hosts(`
  archive.is archive.ph archive.today archive.fo archive.li archive.md archive.vn web.archive.org wayback.archive.org archive-it.org
  ghostarchive.org megalodon.jp
  arquivo.pt perma.cc webarchive.nationalarchives.gov.uk jina.ai
  12ft.io 1ft.io removepaywall.com removepaywalls.com freedium.cfd scribe.rip
  webcache.googleusercontent.com translate.googleusercontent.com cc.bingj.com cdn.ampproject.org translate.goog
`);
/** Google's translator, and the copies of mobile (AMP) pages that Google and Bing serve themselves. */
const isCopyPath = (host: string, brand: string | null, path: string) =>
  (brand === "google" && host.startsWith("translate.")) || ((brand === "google" || brand === "bing") && path.startsWith("/amp/"));

/** Files that are not web pages; the content type is checked as well. */
const FILE_PATH = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub|zip|gz|7z|rar|jpe?g|png|gif|webp|svg|mp[34]|wav|avi|mov|webm|exe|dmg|apk|iso)$/;
const LOGIN_PATH = /(?:^|\/)(?:log-?in|sign-?in|signon|sso|oauth2?|authorize|sign-?up|wp-login\.php)(?:\/|\.\w+$|$)/;

const listed = (host: string, brand: string | null, list: Set<string>) => {
  if (list.has(`${brand}.*`)) return true;
  for (let name = host; name.includes("."); name = name.slice(name.indexOf(".") + 1)) if (list.has(name)) return true;
  return false;
};

/** Why an address is not opened, or null when it may be. Asked again for every address a page redirects to. */
export function skipReason(address: string): SkipReason | null {
  if (!URL.canParse(address)) return "not_a_web_page";
  const url = new URL(address);
  if (url.protocol !== "http:" && url.protocol !== "https:") return "not_a_web_page";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const path = url.pathname.toLowerCase();
  const brand = getDomainWithoutSuffix(host);
  if (listed(host, brand, SOCIAL_AND_PEOPLE_HOSTS)) return "social_or_people_page";
  if (findProhibitedTarget(address) || isCopyPath(host, brand, path) || isHackerNewsSearch(host, brand)
    || [BLOCKLISTED_BRANDS, TERMS_HOSTS, COMPANY_DATABASE_HOSTS, COPY_HOSTS].some(list => listed(host, brand, list))) return "site_not_allowed";
  // The last label is the country or domain type; "co" and "com" before it never match.
  if (listed(host, brand, NEWS_HOSTS) || host.endsWith(".news") || host.split(".").slice(0, -1).some(label => NEWS_NAME.test(label)) || NEWS_PATH.test(path)) return "news_or_magazine";
  if (LOGIN_PATH.test(path) || url.username || url.password) return "login_or_paywall";
  if (FILE_PATH.test(path)) return "not_a_web_page";
  return null;
}
