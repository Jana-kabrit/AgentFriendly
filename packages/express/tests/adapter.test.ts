import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import {
  AgentFriendlyMiddleware,
  createAgentFriendlyMiddleware,
  getAgentContext,
} from "../src/index.js";

import type { AgentFriendlyConfig } from "../src/index.js";
import type { ErrorRequestHandler, Express } from "express";

const AGENT = { "User-Agent": "GPTBot/1.0" };
const BROWSER = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:145.0) Gecko/20100101 Firefox/145.0",
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en",
};
const PAGE = "<html><body><h1>Docs</h1></body></html>";

function createApp(config: AgentFriendlyConfig | AgentFriendlyMiddleware = {}): Express {
  const app = express();
  app.use(createAgentFriendlyMiddleware(config));
  app.get("/docs", (_request, response) => void response.send(PAGE));
  app.get("/json", (_request, response) => void response.json({ email: "a@b.io" }));
  app.get("/context", async (_request, response) => {
    await Promise.resolve();
    response.json({
      fromStorage: getAgentContext()?.tier,
      fromLocals: (response.locals["agentContext"] as { tier: string }).tier,
    });
  });
  app.get("/broken", () => {
    throw new Error("broken route");
  });
  return app;
}

describe("route handlers", () => {
  it("can use response.send without a content type, as in the README", async () => {
    const response = await request(createApp()).get("/docs").set(AGENT);
    expect(response.headers["content-type"]).toBe("text/markdown; charset=utf-8");
    expect(response.text).toBe("# Docs\n");
  });

  it("serve people the original page", async () => {
    const response = await request(createApp()).get("/docs").set(BROWSER);
    expect(response.text).toBe(PAGE);
    expect(response.headers["vary"]).toBe("Accept");
    expect(response.headers).not.toHaveProperty("content-signal");
  });

  it("can read the agent context in both documented ways", async () => {
    const response = await request(createApp()).get("/context").set(AGENT);
    expect(response.body).toEqual({ fromStorage: "known-agent", fromLocals: "known-agent" });
  });

  it("have their JSON masked", async () => {
    const app = createApp({ privacy: { enabled: true } });
    expect((await request(app).get("/json").set(AGENT)).body).toEqual({ email: "[EMAIL]" });
    expect((await request(app).get("/json").set(BROWSER)).body).toEqual({ email: "a@b.io" });
  });
});

describe("requests the SDK answers itself", () => {
  it("never reach the route handler", async () => {
    const app = createApp({ access: { deny: ["/docs"] } });
    const response = await request(app).get("/docs").set(AGENT);
    expect(response.status).toBe(403);
    expect(response.text).toContain("Access Denied");
  });

  it("include tools of an instance, before or after a body parser", async () => {
    const agentFriendly = new AgentFriendlyMiddleware();
    agentFriendly.registerTool<{ name: string }>(
      { tool: "greet", description: "" },
      ({ name }) => ({
        greeting: `Hello ${name}`,
      }),
    );
    const parserFirst = express();
    parserFirst.use(express.json(), createAgentFriendlyMiddleware(agentFriendly));
    for (const app of [createApp(agentFriendly), parserFirst]) {
      const response = await request(app)
        .post("/agent/tools/greet")
        .set(AGENT)
        .send({ name: "Ada" });
      expect(response.body).toEqual({ greeting: "Hello Ada" });
    }
  });
});

describe("mounted below a path", () => {
  it("still matches rules against the full path", async () => {
    const app = express();
    const router = express.Router();
    router.use(createAgentFriendlyMiddleware({ access: { deny: ["/api/private/**"] } }));
    router.get("/private/data", (_request, response) => void response.send("secret"));
    app.use("/api", router);
    expect((await request(app).get("/api/private/data").set(AGENT)).status).toBe(403);
  });
});

describe("errors", () => {
  const reportError: ErrorRequestHandler = (error: Error, _request, response, _next) => {
    response.status(500).type("text/plain").send(error.message);
  };

  it("of a route reach the error handler of the application", async () => {
    const app = createApp();
    app.use(reportError);
    const response = await request(app).get("/broken").set(AGENT);
    expect(response.status).toBe(500);
    expect(response.text).toBe("broken route");
  });

  it("of the SDK do too, instead of leaving the request hanging", async () => {
    const agentFriendly = new AgentFriendlyMiddleware();
    agentFriendly.process = () => Promise.reject(new Error("pipeline failed"));
    const app = createApp(agentFriendly);
    app.use(reportError);
    expect((await request(app).get("/docs").set(AGENT)).text).toBe("pipeline failed");
  });
});
