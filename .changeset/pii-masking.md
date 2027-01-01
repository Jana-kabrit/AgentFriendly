---
"@agent-friendly/core": minor
---

Masking personal data no longer destroys other data.

- Dates, prices and order numbers are left alone. A card number must have a valid check digit, a phone number must be written like one, and a date only counts if the text calls it a date of birth
- JSON keeps its formatting and large numbers exactly. New function `maskJsonText`
- Fields inside arrays are masked, and the original object is not modified
- A delegation token can lift the masking for one kind of data with a scope such as `reveal:email`

**Migration:** remove `privacy.nerEnabled`, `privacy.reversibleTokenization` and `privacy.tokenizationSecret`. The first two never did anything, and masking has always been one-way.
