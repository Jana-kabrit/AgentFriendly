# Adding an Agent to the Database

`data/agents.json` is the source for both SDKs. After changing it, run:

```bash
pnpm --filter @agent-friendly/ua-database sync
pnpm --filter @agent-friendly/ua-database validate
```

`sync` writes the copies that are published with the TypeScript and the Python package. Commit them too: a test fails if they are outdated.

## What belongs here

Add an agent when its operator documents it, or when you see it in your logs and can link to evidence.

Do **not** add:

- HTTP libraries such as `python-requests` or `axios`. Many programs that are not agents use them
- Tokens that also occur in the User-Agent of a browser. Everything in the database is treated as an agent, so a wrong entry hits people

## Match types

| Type     | Matches                                                                                | Use it                                    |
| -------- | -------------------------------------------------------------------------------------- | ----------------------------------------- |
| `token`  | The product token as a word of its own, anywhere in the string, without regard to case | Nearly always                             |
| `exact`  | The whole string                                                                       | If the agent sends nothing but one word   |
| `prefix` | The beginning of the string                                                            | If the token would be ambiguous elsewhere |
| `regex`  | A regular expression                                                                   | If nothing else works                     |

Most agents name themselves in the middle of a string that starts like a browser's:

```text
Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.3; +https://openai.com/gptbot)
```

The entry for it is `"pattern": "GPTBot", "matchType": "token"`. A longer pattern wins over a shorter one, so `Applebot-Extended` is not mistaken for `Applebot`.

## Categories

| Category              | For                                                                                             |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `training-crawler`    | Collects data for training models                                                               |
| `search-bot`          | Builds the index of an AI search product                                                        |
| `interactive-agent`   | Fetches pages while a person waits for the answer                                               |
| `browser-agent`       | Operates a browser and says so                                                                  |
| `traditional-crawler` | Search engines and link previews. **They are served like a browser**, and no agent rule applies |

The last one matters: a search engine that gets something else than people do may punish the site for it.

## Fields

| Field                 | Description                                                                         |
| --------------------- | ----------------------------------------------------------------------------------- |
| `pattern`             | What to look for                                                                    |
| `matchType`           | See above                                                                           |
| `agentName`           | Readable name                                                                       |
| `operator`            | Company or project. Spell it like in the other entries: site owners use it in rules |
| `operatorUrl`         | Website of the operator, or `null`                                                  |
| `category`            | See above                                                                           |
| `description`         | What it does, in one sentence                                                       |
| `verificationSupport` | Whether it signs its requests (Web Bot Auth)                                        |
| `firstSeen`           | `YYYY-MM-DD`, or `null` if unknown                                                  |
| `sources`             | Links to evidence, the operator's own documentation first                           |

## A test

Add a real User-Agent string of the agent to [`conformance/user-agents.json`](../../conformance/user-agents.json), copied from the operator's documentation or from a log. Do not shorten it: a made-up string proves nothing.

## Where to look

- The documentation of the operators
- [crawler-user-agents](https://github.com/monperrus/crawler-user-agents), with strings that were observed
- [Known Agents](https://knownagents.com), formerly Dark Visitors
- Your own logs
