/**
 * Common English words, above all ones that are also company names. In a job
 * advert such a word says nothing about whose advert it is: "Scale our
 * platform", "Remote role". Used by company-open-jobs where the adverts are
 * the only evidence of a board's owner. A word that is absent here is still
 * caught when the adverts write it without a capital.
 */
export const ORDINARY_WORDS: ReadonlySet<string> = new Set(`
ability able about above academy access accord account ace achieve acorn across act action active adapt add admiral advance
advantage affirm agency agent agile agree ahead aid aim air alarm album alert align alive all alliance alloy ally almond alpha alpine
alt always amber ambition amount amp amplify amplitude anchor angle animal answer ant any apart apex app apple apply arc arcade arch
archer area arena argo ark arm armada army around arrow art artery artisan ascend ascent ash ask aspect aspen aspire asset assist
assured astra atlas atom attain attentive audit august aura aurora author auto autumn avant avenue aware away axiom axis axle
baby back badge bait balance ball ballad bamboo band bank banner bar bark barn barrel base basic basil basis basket bat batch bay
beacon beam bean bear beat beauty bee beehive behind being bell bench bend benefit best beta better beyond big bill bind
bird birch bit bite black blade blank blend blink block bloom blossom blue board boat bold bolt bond bone bonsai bonus book boom boost
boot border boss both bottle bounce bow bowl box brace braid brain branch brand brass brave braze bread break breeze brew brick bridge
brief bright brilliant bring broad bronze brook brother brush bubble bud buddy budget buffer build builder bulb bullet bump bundle
burn burrow burst bus business butter button buy buzz cabin cable cactus cake calendar call calm camp campus can canary candid candle
candor canopy canvas canyon cap capable capital captain capsule capture car caravan carbon card care cargo carrot carry cart
cascade case cash cast castle catalog catalyst catch cause cedar cell cellar center central century certain chain chair chalk
challenge chamber champion chance change channel chapter character charge chariot charm chart chase check cheer cherry chess chief
chime chip choice chord chorus cinder cipher circle circuit circus citadel citizen city civic claim clarify clarity class classic
clay clean clear clever cliff climate climb clip clock close cloud clover club cluster coach coal coast coat cobalt code coda cog
coil coin cold collect collective colony color column comb come comet comfort command commerce common community compass complete
component compose compound concept concert concord concrete conduit cone confluence connect console consul contact content context
continue contour contrast control convoy cook cookie cool cooper copper copy coral cord core cork corner cosmos cotton council count
counter country courier course court cove cover craft crane crate create creator credit creek crescent crest crew cricket crisp
critical crop cross crossing crow crowd crown cruise crystal cube cultivate culture cup curator cure current cursor curve custom cut
cycle daily dance dark dart dash data date dawn day deal dear decide deck deep deer degree deliver delta demand den dental depot depth
derive descript desert design desk detail develop device dial diamond dice diet digest digital direct discord discover discovery dish
dispatch distill district dive divvy dock doctor document dog dollar dolphin domain dome domino done door dot double dove down dozen
draft dragon draw dream dress drift drill drip drive drone drop drum dual dune dusk dust duty dynamic eager eagle ear early earnest
earth ease east easy echo eclipse edge edit effect effective effort egg eight elastic elder electric element elephant elevate elevator
elite elm embark ember emerald emerge empire employ empower enable encore encounter end energy engage engine enjoy enough ensemble
enter enterprise entrance envelope envoy epic epoch equal equip era essence essential estate eternal even event ever every evident
evolve exact example excel exchange expand expert explore express extend eye fable fabric face fact factor factory fair faith falcon
fall family famous fan far farm fast fathom favor feather feature feed feel fellow fern festival fetch few fiber fiddler field fig
figure file fill film filter final finch find fine finish fir fire first fish fit five fix flag flagship flame flare flash flat fleet
flex flexible flight flint flip float flock flood floor flora flow flower fluent fluid fly focus fog fold follow food foot for force
ford forest forge fork form formal formation formula fort forte forth fortress forum forward foundation founder foundry fountain four
fox fraction fragment frame free freedom freight frequency fresh friday friend front frontier frost fruit fuel full fun function
fund fungible fuse fusion future gain galaxy gallery game gamma garage garden garner gas gate gateway gather gauge gear gem general
generation generator genius gentle genuine ghost giant gift gig ginger give glacier glass glean gleam glide globe glory glow glue goal
gold golden good gospel grace grade grain grand grant graph graphite grass gravity great green grid grip grit ground group
grove grow growth guard guardian guide guild guru gusto habit half hall halo hammer hand handle handy hang happy harbor hard harmony
harness harvest hatch haven hawk hazel head health heap heart hearth heat heavy hedge height helix hello helm help herb here heritage
hero heron hex hidden high highlight hill hint hippo history hive hold home honest honey honor hook hope horizon horn horse host hot
hour house hub huddle hull human humble hunt hunter hybrid ice icon idea ideal identity image imagine impact imprint improve impulse
in include income increase index indigo industry infinite infinity influence inform ink inner input inside insight inspire instant
instinct integral integrate intent interact intercom interest interface interval into invent invest invite iris iron island ivory ivy
jade jar jasper jet jewel job join joint journal journey joy judge juice jump junction june jungle juniper just keen keep kernel
kettle key keystone kick kind kindle king kingdom kit kitchen kite knight knot know knowledge koala label labor lace ladder lake lamp
lance land landing landmark language lantern large lark laser last lasting latch late latitude lattice launch laurel lava lavender law
lawn layer lead leader leaf league lean leap learn lease leather ledger left legacy legal legend lemon lemonade lending lens leopard
less lesson let letter level lever liberty library life lift light lighthouse lightning like lilac lily lime limit limitless line
linear link lion list listen little live lively living load loan local locale lock locus loft log logic long look loom loop lotus
loud love loyal lucid luck lucky lull lumber lumen luminous luna lunar lunch lush lyric machine made magic magnet magnetic main
maker mammoth manage mango manifest manifold manner mantle map maple marathon marble march margin marigold marine mark marker market
mars marvel mask mason mass mast master match material matrix matter maven may maze meadow mean measure medal medium meet melody
member memo memory mention menu merchant mercury merge merit mesh message meta metal meteor meter method metric metro mid middle
might mighty mile milestone mill mind mine mineral mint minute miracle mirror mission mist mix mixer mob mobile mode model modern
module moment momentum monday money monitor monograph month monument moon moonlight more morning mosaic moss most mother motion motive
motor mountain move movement mural muse music must mutual mystic name narrative narrow nation native natural nature navigate navigator
near nebula nest net network neutral never new news next nexus night nimble nine noble node noise nomad noon normal north nose note
notable notch nothing notice notion nova novel now number nurture oak oasis oath object observe obsidian ocean octave odd odyssey off
offer office olive omega omni on once one onion only onward onyx opal open opera operate optic optimal optimism option oracle orange
orbit orchard orchestra orchid order organic origin original other otter outer outlet outlook outpost outreach oval over owl own owner
ox oyster pace pack packet paddle page paint pair palace palette palm panda panel panorama paper parachute parade paradigm paragon
parallel parcel park part particle partner pass passage passion passport past patch path patient pattern pause pave pay payback peak
pearl pebble pelican pen pencil penguin people pepper perch perfect perform period perk permit person perspective phase phoenix photo
piano pick picnic picture piece pier pigment pillar pilot pin pine pinnacle pioneer pipe pipeline pitch pivot pixel place plaid plain
plan plane planet plank plant plate platform play playbook player plaza please pledge plot plow plug plum plural plus pocket pod poem
poet point polar polaris pole policy polish poll pond pool pop poplar poppy port portal portfolio portrait position positive possible
post postal posture pot potential powder power practice prairie precise prefect prefer premier premise present press presto prevail
pride prime primer principal principle print prism private prize pro probe process produce product profile profit program progress
project promise proof propel proper prophet prose prosper protect protocol proton proud prove provide provision prudent public pull
pulley pulp pulse pump punch pupil pure purple purpose push puzzle pyramid quail quality quantum quarry quartz quest quick quiet quill
quilt quince quorum quote rabbit race radar radiant radio radius raft rail rain rainbow raise rally ramp ranch range ranger rapid rare
rate raven raw ray reach react ready real realm reason rebel recall recharge record red reef refine reflect reform refresh region
register relate relative relay release reliance relief remark remedy remember remote render renew replay replicate reply report rescue
reserve reset resident resilience resolve resonance resource respond rest restore result retool return reveal reverse review revive
rhythm ribbon rice rich ride ridge right rigor ring ripple rise rival river road roam robin robust rock rocket role roll roof room root
rooted rope rose rotate round route routine row royal ruby rule run runway rush sable saddle safe safeguard saga sage sail salad salt
same sample sand sandbox sapphire satellite satin sauce savvy say scale scan scene scholar school science scope score scout screen
script scroll sea seal search season seat second secret section sector secure see seed seek segment select self sell send senior sense
sentinel sentry sequence sequoia serene series serve service session set settle seven shade shadow shape share sharp shed sheet shelf
shell shelter shield shift shine ship shop shore short shot show side sidekick sierra sift sight sigma sign signal signature silicon
silk silver simple simplicity single site six size sketch skill sky skyline slab slack slate sleep slice slide slope slow small smart
smile smooth snap snow social soft sol solar solid solo solution solve sonar song sonic soon sound source south space spade span spark
sparrow speak special spectrum speed spell sphere spice spider spin spiral spirit splash split spoke sponge spoon sport spot spotlight
spread spring sprint sprout spruce square squad stable stack staff stage stake stand standard star start startup state statement static
station statue stay steady steam steel stellar stem step stereo still stitch stock stone stop storage store storm story
strand strategy stream street strength stretch stride strike string strip stripe stroke strong structure studio study style sublime
substance such sudden sugar suite sum summer summit sun sunday sunny sunrise sunset super supply support sure surface surge survey
sustain swallow swan swap sweet swell swift swing switch sword symbol symphony sync system table tablet tack tackle tact tag take tale
talent talk tall tandem tangent tango tank tap tape target task taste tea teach team tear tech technology tectonic telescope tell
temple tempo ten tend tender tenet tent term terra territory test text texture thanks theme theory there thesis thing think third
thistle thread three thrive through throne thunder tic ticket tide tie tiger tile till tilt timber time tin tiny tip titan title toast
today together token tome tomorrow tone tool top topaz topic torch tortoise torus total touch tower town track trade tradition trail
train transform transit transport travel tray treasure treat tree trek trellis triangle tribe trident trigger trim trinity trip triumph
tropic true trumpet trunk trust truth tube tulip tune tunnel turbine turn turtle twelve twenty twig twin twist two type ultra umbrella
under union unique unison unit unite unity universal universe up uplift upper upright upstream upward urban urgent us use user utility
valley valor value valve van vanguard vantage vapor variant varied vast vault vector vega velocity velvet vendor venture verb verdict
verge verify verse version vertex vertical very vessel vest veteran via vibe victory video view vigil village vine vintage violet
virtual virtue visible vision visit vista visual vital vivid voice volley volt volume voyage wagon walk wall walnut wander want ward
warehouse warm warp wash watch water watershed wave wax way wealth weave web wedge weekend weight welcome well west whale wheat wheel
when whisper whistle white whole wide wild will willow win wind window wing winter wire wise wish with within wolf wonder wood word
work workshop world worth worthy wow wrap wren write yard year yellow yes yield yoga young your youth zebra zen zenith zero zest zone zoom
`.trim().split(/\s+/));

/**
 * What adverts of any company name with a capital: languages and tools people
 * work with, spoken languages, days, months and common short forms.
 */
export const ADVERT_TERMS: ReadonlySet<string> = new Set([
  ...`python java javascript typescript ruby rails rust golang go swift kotlin scala php perl haskell elixir erlang clojure julia matlab fortran cobol lua dart
react angular vue svelte node node.js nodejs next.js django flask fastapi spring laravel symfony dotnet .net c c++ c# r sql nosql graphql rest html css sass webpack
kubernetes k8s docker terraform ansible jenkins linux unix windows macos ios android git github gitlab bash helm prometheus grafana nginx
postgres postgresql mysql mariadb mongodb redis kafka spark hadoop hive airflow dbt elasticsearch cassandra rabbitmq snowflake databricks bigquery redshift
pandas numpy pytorch tensorflow keras jupyter aws azure gcp salesforce hubspot sap oracle jira confluence excel powerpoint word office tableau looker figma photoshop
google microsoft amazon apple linkedin slack zoom saas paas api apis sdk ai ml llm nlp gpt iot erp crm seo sem kpi okr b2b b2c devops mlops fintech
english german french spanish italian portuguese dutch swedish danish norwegian finnish polish czech hungarian romanian greek turkish russian ukrainian arabic hebrew hindi mandarin chinese japanese korean
monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december christmas easter
europe european asia african africa american america emea apac latam dach nordics benelux mena uk usa us eu gmbh inc ltd llc ceo cto cfo coo cpo hr it pr qa ux ui rd mba phd bsc msc gdpr soc iso agile scrum kanban lean bachelor master degree university`.split(/\s+/),
  "google cloud", "machine learning", "artificial intelligence", "data science", "north america", "south america", "latin america", "middle east", "open source", "human resources", "computer science", "customer success", "product management", "silicon valley", "bay area",
]);
