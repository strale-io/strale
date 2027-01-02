Intent: an agent can read the tool list without filling its context.

- `GET /v1/capabilities` takes `category`, `q`, `limit` and `fields=compact`, applied after the kept list. An answer with any of them also has `total`. Without them it is byte-identical to before (compared on one local database).
- An unknown category, a bad `limit` and another `fields` value answer 400. Any other parameter is still ignored.
- `q` uses the word search behind `GET /v1/suggest/typeahead`, so it shares its weak spots.
- OpenAPI now says that `cost_class` is what the source costs Strale, not the caller.

Next: none.
