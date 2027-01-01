Intent: record one word for the kind of site or link that led to a website sign-up, so the weekly table of paying buyers can say where accounts came from.

- `apps/web/src/lib/signup-source.ts` holds the fixed list. The word is read from the sign-up page's own referrer and address when the form is sent. No cookie, no storage, no links changed. It goes in the existing `users.signup_src`.
- The referrer comes first. An address can name only our own links (`npm-readme`, `free-tier-limit` and so on), never a kind of site.
- Only someone who lands on the sign-up page straight from another site gets a word. Someone who looks around first arrives from strale.io and gets none.
- The Privacy page says so in section 2. It waits for the founder's yes to that sentence.

After deploy: `SELECT signup_src, count(*) FROM users WHERE created_at > '<deploy>' GROUP BY 1` shows the words on new website sign-ups.
