# DPIA: `speech-to-text`

**Status:** draft. The tool is hidden and not on sale, and its service is not running. The founder confirms or changes this note, and the personal-data label in the manifest, before launch.
**Last reviewed:** 2027-01-01 (written by engineering, not a legal review)
**Owner:** Strale (processor for the recordings a customer sends)
**Re-review trigger:** launch, a change of model or of where the service runs, speaker names or any other recognition of who is speaking, or a change to how long outputs are kept

## 1. Description of processing

`speech-to-text` takes one audio or video file, by link or inside the call, and returns what was said as text with times.

1. The API fetches the file the customer names, once, or takes it from the call.
2. It sends the file to Strale's own speech service over a private network.
3. The service decodes the sound, tells the language, and turns speech into text with open models that run there. Then it deletes the file.

**Personal data categories processed**: voices, and whatever is said about anyone. That can include names, contact details and special-category data
(Art. 9), such as health, religion or politics. The speakers may not know that the recording is processed.

**What is not done**: no one is recognised by voice, no voiceprint is made, speakers are not told apart, and feelings are not judged.
The recordings are not used to train anything.

**Where processing happens**: on Strale's own servers at Railway, in the same region as the API (US East). No other company receives the sound or the text
from Strale.

**What is kept**: the recording is never stored. The text and the link, without the part after the question mark, are kept with the record of the call
for 90 days, as for every call. For a file sent in the call, its SHA-256 is kept and not the file. The logs hold sizes, times and outcomes, not text.

## 2. Necessity and proportionality

**Lawful basis** (controller-side): the customer's to choose, and it depends on the recording: for example consent, a contract, or Art. 6(1)(f) with the
customer's own balancing test. Special-category data also needs a ground in Art. 9(2). Recording a conversation can need the speakers' consent
under national law.

**Necessity**: the sound has to be read to be written down. Running the models ourselves means that the recording goes to no further company.

**Proportionality**: one call reads one file and at most 15 minutes. The answer holds the text, its times and facts about the file,
and nothing about who spoke.

## 3. Risks to rights and freedoms

| Risk | Likelihood | Severity | Notes |
|---|---|---|---|
| **Special-category or confidential content** in a recording | Medium | High | Cannot be seen beforehand. The text is kept for 90 days with the call. |
| **People who do not know** that the recording is processed | Medium | Medium | Only the customer can inform them. |
| **Wrong words** put in someone's mouth, above all names, numbers and negations | High | Medium | About 5 words in 100 were wrong in English and German and 9 in Swedish, on short sentences read aloud. |
| **Words left out** because part of the file was lost | Low | Medium | Damaged files are refused, or read with a note that says how many seconds have no sound. Some damage leaves no trace; the limitations say which. |
| **A recording the customer has no right to** | Low | Medium | Media platforms are refused, and links behind a sign-in cannot be read. |
| **Someone gets at the file** while it is being read | Low | High | It exists only during the call, in a service without a public address. |
| **Transfer to the United States** | Certain | Low to medium | The API and its records are there already; this adds voices and speech. |

## 4. Mitigations

- The file is deleted when the call ends, whether it succeeds or not.
- The service has no public address, takes requests only with a shared secret, and reads each file in a process of its own under a user with few rights.
- A signed link is stored without its key.
- The manifest says that words can be wrong, that the text should be checked against the recording, what is kept and for how long.
- The output is labelled as made by AI.
- The manifest proposes `processes_personal_data: true`.

## 5. Residual risk and decision

Engineering's view: **medium**, because of what a recording can hold and not because of what the tool does with it. It is highest for customers who send
health, legal or job interviews; they should make their own assessment first.

Open, for the founder before launch:

- whether this note and the personal-data label stand
- whether 90 days is right for text from recordings, or whether it should be shorter for this tool
- whether the Privacy page should name this tool

## 6. Consultation

No one has been consulted yet. The DPO function (petter@strale.io) is to be asked before launch (Art. 35(2)). Whether the supervisory authority
must be asked first (Art. 36) follows from that.
