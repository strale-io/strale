Intent: `translate` should return the translation whatever the text contains, and long texts it accepts should fit in the answer.

# 2026-12-31: translate answers in plain text

## What changed

- **The cause.** The model wrote the translation inside a JSON string. One unescaped quote in it made the whole answer unreadable, and the caller got "Translation failed." The model now answers with two header lines and the translation between markers, so nothing in the text needs escaping. The markers are random for each call; an answer without exactly one of each, or with much text after them, fails uncharged. The public answer has the same four fields.
- **Temperature 0.** A translation should be faithful and the same each time. A repeated call therefore gets the same answer, also when that answer is a refusal.
- **Long texts.** The answer may use up to 5,400 tokens (was 4,000), and less for long texts in scripts that need more tokens to read, so an answered call stays under its price. A Chinese, Japanese or Korean text that clearly cannot fit is refused before the model runs. No text gets a smaller answer budget than before.
- `buildSystemPrompt` takes an optional reply rule. Every other tool still gets the JSON rule, word for word.

## Not verified

- No live model call was made. The token estimates are deliberately rough, and the writing speed behind the 5,400 limit is an estimate: it needs 108 tokens a second. The time stays at 50 seconds because many callers stop waiting at 60.
- A long Latin-script text translated into a script with more tokens per character (Hindi, Thai) can still be cut off. The refusal then says how much to send per call.

## Next

- "Translation failed." is an unclassified failure: it counts against neither the circuit breaker nor the quality floor.
- Other tools make the model write long free text inside a JSON string (`readme-generate`, `code-convert`, `prompt-compress`, `pii-redact`, `email-draft`). Same weakness, not changed here.
