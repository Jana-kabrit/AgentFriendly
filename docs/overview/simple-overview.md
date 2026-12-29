# AgentFriendly for Beginners

For engineers who are new to AI agents on the web. Every term is explained. For using the SDK, start with the [documentation](https://jana-kabrit.github.io/AgentFriendly/guides/quick-start/).

## 1. What is an agent?

An **AI agent** is a program that uses a large language model to decide what to do next, and does it: it reads websites, calls APIs, fills in forms. You have probably met some:

- **Coding assistants** such as Claude Code or Cursor read documentation while they work
- **ChatGPT or Perplexity** visit websites to answer a question
- **Browser agents** click through a shop on somebody's behalf
- **Crawlers** such as GPTBot collect text to train models. They are not agents in the strict sense, but a website has to deal with them all the same

Most of them request pages like `curl` does: one HTTP request, no JavaScript, no pictures. Some operate a real browser.

## 2. What is the problem?

**For the agent**: a web page is made for eyes. Menus, banners, scripts and styles surround the content. A language model reads text in **tokens**, which are about four characters long, and every token costs time and money. On a typical page, most of them are wasted.

**For the owner of the website**: agents are invisible in tools such as Google Analytics, because these need JavaScript. The owner does not know who they are. Everyone can claim to be GPTBot in the `User-Agent` header. And the only way to set rules is `robots.txt`, a file that politely asks.

## 3. What does AgentFriendly do about it?

It is a **middleware**: code that sits between the web server and your application, and sees every request before you do and every response before the visitor does.

Think of the reception desk of an office building. The desk sees who comes in, gives out badges, keeps some doors closed, and hands visitors a map. People who work there walk past it.

That is what happens to a request:

1. **Who is it?** The desk looks at the request and gives it a badge, the **trust tier**: a person, a suspected agent, a known agent, or a verified agent
2. **A person?** Walks through. Nothing changes for them
3. **An agent?** The rules apply. Is this door open to it? Has it asked too often? Does it have to pay?
4. **Your application answers** as always
5. **On the way out**, the page is converted to **markdown**, a simple text format with headings and lists, and personal data is blacked out

## 4. The nine layers

The code calls the parts of this process layers. The numbers are historic and not the order in which they run.

| Layer | Name          | In one sentence                                             |
| ----- | ------------- | ----------------------------------------------------------- |
| 0     | Detection     | Who is asking, and how sure is that?                        |
| 1     | Discovery     | The map: files that tell agents what the site offers        |
| 2     | Content       | Markdown instead of HTML                                    |
| 3     | Analytics     | A record of what agents do                                  |
| 4     | Access        | Which doors are open to which agents, and how often         |
| 5     | Privacy       | `jane@example.com` becomes `[EMAIL]`                        |
| 6     | Tools         | Functions that agents can call, instead of operating a form |
| 7     | Monetization  | A price per request                                         |
| 8     | Multi-tenancy | An agent that acts for one of your users                    |

## 5. Four ideas that take a moment

### How can a request prove who sent it?

With a **digital signature**. The operator of the agent has a pair of keys. The private one signs each request, and the public one, which is published on the operator's website, checks the signature. Nobody can produce a valid signature without the private key. It works like a seal on a letter.

But a seal only proves whose seal it is. Everyone can have one made. That is why you list the operators whose seals you accept. The seal also has to be on a letter to _you_: somebody else could pass on a sealed letter that they have received. The standard for this is called **Web Bot Auth**.

### How can a program pay?

HTTP has had the status `402 Payment Required` since 1997, and nobody used it. The protocol **x402** gives it a meaning. The server answers "this costs one cent", the agent signs a payment in **USDC**, a digital currency that is always worth one dollar, and asks again. A service called **facilitator** checks the payment and moves the money. No account, no credit card form.

### How can an agent act for Alice, but not for Bob?

Alice tells your application that her assistant may see her orders. Your application gives the assistant a **delegation token**: a signed note that says "for Alice, may read orders, valid for one hour". The assistant shows it with every request. It cannot change what the note says, and you can withdraw it.

### Why can a cache be dangerous?

A **CDN** stores copies of your pages close to your visitors. Now that one address has two versions, it could store the markdown one and give it to people. The middleware marks each response so that this does not happen.

## 6. What it cannot do

- Recognize an agent that uses a real browser and does not say so
- Stop somebody who wants to hide. The rules are for agents that can be recognized
- Replace a login. What must stay private needs authentication

## Next

- [Quick start](https://jana-kabrit.github.io/AgentFriendly/guides/quick-start/)
- [Architecture](../architecture/README.md), before you change the code
- [What else exists](../research/04-literature-review-december-2026.md), and when it is the better choice
