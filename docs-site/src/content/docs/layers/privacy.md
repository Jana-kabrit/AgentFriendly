---
title: "Layer 5: Privacy"
description: Personal data is masked before a response reaches an agent.
---

What an agent reads goes to the company that runs its model. With masking on, personal data in your responses is replaced before that happens. It is off by default.

```typescript
createAgentFriendlyMiddleware({ privacy: { enabled: true } });
```

An agent then reads "Contact [EMAIL] or [PHONE]". People see the original. Masking applies to text and JSON responses, and to the results of [tools](/layers/tools). Server-sent events are the exception: they pass through as they come, unmasked.

## What is recognized

| Name            | Placeholder       | Recognized as                                              |
| --------------- | ----------------- | ---------------------------------------------------------- |
| `email`         | `[EMAIL]`         | Email addresses                                            |
| `phone`         | `[PHONE]`         | North American numbers, and international numbers with `+` |
| `credit-card`   | `[CREDIT_CARD]`   | 13 to 19 digits with a valid check digit                   |
| `ssn`           | `[SSN]`           | US Social Security numbers, written with dashes            |
| `ipv4`          | `[IP_ADDRESS]`    | IPv4 addresses                                             |
| `date-of-birth` | `[DATE_OF_BIRTH]` | A date after "born", "DOB" or "date of birth"              |
| `zip-code`      | `[ZIP_CODE]`      | US ZIP codes after a state, as in an address               |

The patterns avoid false alarms: prices, order numbers and publication dates stay readable.

:::caution
Patterns find what looks like personal data. They cannot find names, or a street address in a sentence. Do not rely on masking to publish data that agents must never see: leave it out of the response.
:::

## Add your own patterns

```typescript
createAgentFriendlyMiddleware({
  privacy: {
    enabled: true,
    additionalPatterns: [/CUSTOMER-\d{8}/],
    excludeRoutes: ["/contact"],
  },
});
```

Matches of your patterns become `[REDACTED]`. In this example, the contact page keeps its email address.

## Mask fields of a tool result

For structured data, name the fields. They are always masked, whatever they contain, and even if `privacy.enabled` is off:

```typescript
agentFriendly.registerTool(
  {
    tool: "findOrder",
    description: "Find an order by its number",
    piiFields: ["customer.name", "customer.address"],
  },
  ({ orderNumber }) => database.orders.find(orderNumber),
);
```

A path reaches into lists: `orders.address` is the address of every order.

## Reveal data to an agent of the user

An agent that acts for a user may be allowed to see that user's data. A [delegation token](/layers/multi-tenancy) lifts masking for one kind of data with a scope such as `reveal:email`, or `reveal:customer.name` for a field.

## Options

| Option               | Default  | Description                                          |
| -------------------- | -------- | ---------------------------------------------------- |
| `enabled`            | `false`  | Whether to mask responses                            |
| `additionalPatterns` | `[]`     | Regular expressions for data that only your site has |
| `applyToRoutes`      | `["**"]` | Path patterns to mask                                |
| `excludeRoutes`      | `[]`     | Path patterns to leave as they are                   |
