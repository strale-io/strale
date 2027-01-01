Intent: a translate call full of emoji must not cost us more than its price.

An emoji is two characters long and up to three tokens. `translate` counted it as two, so a text of 10,000 emoji (the limit of 20,000 characters) could cost $0.0575 against a price of $0.054 by wallet. It now counts three. Such a text gets 4,000 tokens for the answer instead of 5,400, and costs at most $0.0505. Texts without emoji get the same room as before, and the limit for the caller does not change.

Way back: revert the pull request. Nothing is stored.
