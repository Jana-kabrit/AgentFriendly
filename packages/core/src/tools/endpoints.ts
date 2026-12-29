import { maskJsonFields } from "../privacy/masker.js";
import { MAX_REQUEST_BODY_LENGTH, normalizePath } from "../request.js";

import { InMemoryTaskQueue } from "./task-queue.js";

import type {
  CallRefusal,
  RegisteredTool,
  TaskHandlerDefinition,
  ToolRegistry,
} from "./registry.js";
import type { Task } from "./task-queue.js";
import type { AgentContext } from "../types/agent-context.js";
import type { AgentRequest } from "../types/agent-request.js";
import type { HandledResponse } from "../types/agent-response.js";
import type { DiscoveryConfig, ToolsConfig, X402RouteConfig } from "../types/config.js";

/**
 * Layer 6 — Tool Endpoints
 *
 * - POST {basePath}/tools/{name}  — call a tool; `?version=` selects a version
 * - POST {basePath}/tasks/{name}  — start a task, answers 202 with a URL to poll
 * - GET  {basePath}/tasks/{id}    — status and result of a task
 * - POST {basePath}/converse      — ask the site a question (AHP MODE2)
 *
 * Other paths below the base path are left to the site.
 */

/** A request that matches one of the endpoints. */
export type ToolCall =
  | { readonly kind: "tool"; readonly tool: RegisteredTool }
  | { readonly kind: "start-task"; readonly task: TaskHandlerDefinition }
  | { readonly kind: "task-status"; readonly taskId: string }
  | { readonly kind: "converse" }
  | { readonly kind: "unknown"; readonly name: string };

/** The converse handler receives the question like any other tool input. */
const CONVERSE_TARGET = {
  schema: {
    type: "object",
    properties: { question: { type: "string", minLength: 1 }, context: { type: "object" } },
    required: ["question"],
  },
} as const;

export class ToolEndpoints {
  private readonly taskQueue: InMemoryTaskQueue;

  constructor(
    private readonly registry: ToolRegistry,
    private readonly config: Required<ToolsConfig>,
    private readonly converseEndpoint: DiscoveryConfig["converseEndpoint"],
  ) {
    this.taskQueue = new InMemoryTaskQueue(config.resultRetentionSeconds, config.taskTimeoutMs);
  }

  /** Work out which endpoint a request is for, or null if it is not for the tools layer. */
  resolve(request: AgentRequest): ToolCall | null {
    if (!this.config.enabled) return null;

    const path = normalizePath(request.path);
    const basePath = normalizePath(this.config.basePath);
    if (!path.startsWith(`${basePath}/`)) return null;
    const [collection, name, ...rest] = path.slice(basePath.length + 1).split("/");
    if (rest.length > 0) return null;

    if (request.method === "POST" && collection === "converse" && name === undefined) {
      return this.converseEndpoint ? { kind: "converse" } : null;
    }
    if (name === undefined) return null;
    if (request.method === "POST" && collection === "tools") {
      const tool = this.registry.getTool(name, request.query["version"]);
      return tool ? { kind: "tool", tool } : { kind: "unknown", name };
    }
    if (request.method === "POST" && collection === "tasks") {
      const task = this.registry.getTask(name);
      return task ? { kind: "start-task", task } : { kind: "unknown", name };
    }
    if (request.method === "GET" && collection === "tasks") {
      return { kind: "task-status", taskId: name };
    }
    return null;
  }

  /** The price of a call, for tools that have one. */
  pricingFor(call: ToolCall | null): X402RouteConfig | null {
    if (call?.kind !== "tool") return null;
    const { pricing, description } = call.tool.definition;
    if (pricing?.model !== "per-request") return null;
    return { price: pricing.amount ?? 0, description };
  }

  /** Run a call and build the response. */
  async handle(
    call: ToolCall,
    request: AgentRequest,
    context: AgentContext,
  ): Promise<HandledResponse> {
    if (call.kind === "unknown") return errorResponse(404, `"${call.name}" does not exist.`);
    if (call.kind === "task-status") {
      const task = this.taskQueue.getTask(call.taskId, context);
      return task ? jsonResponse(200, taskBody(task)) : errorResponse(404, "Task not found.");
    }

    const body = await readJsonObject(request);
    if ("error" in body) return errorResponse(body.statusCode, body.error);
    const { input } = body;

    switch (call.kind) {
      case "tool": {
        const { definition, handler } = call.tool;
        const refusal = this.registry.findRefusal(definition, input, context);
        if (refusal) return refusalResponse(refusal);
        return runHandler(definition.tool, async () =>
          maskJsonFields(await handler(input, context), definition.piiFields ?? [], context),
        );
      }
      case "start-task": {
        const refusal = this.registry.findRefusal(call.task, input, context);
        if (refusal) return refusalResponse(refusal);
        return this.startTask(call.task, input, context);
      }
      case "converse": {
        const refusal = this.registry.findRefusal(CONVERSE_TARGET, input, context);
        if (refusal) return refusalResponse(refusal);
        const { question, context: details } = input as ConverseInput;
        return runHandler("converse", async () =>
          this.converseEndpoint?.handler(question, details),
        );
      }
    }
  }

  private startTask(
    task: TaskHandlerDefinition,
    input: Record<string, unknown>,
    context: AgentContext,
  ): HandledResponse {
    const startedTask = this.taskQueue.enqueue(task.name, input, task.handler, context);
    if (!startedTask) return errorResponse(503, "Too many tasks are running. Please retry later.");
    const pollUrl = `${normalizePath(this.config.basePath)}/tasks/${startedTask.id}`;
    return jsonResponse(202, { ...taskBody(startedTask), pollUrl });
  }
}

interface ConverseInput extends Record<string, unknown> {
  question: string;
  context?: Record<string, unknown>;
}

type ParsedBody =
  | { readonly input: Record<string, unknown> }
  | { readonly statusCode: 400 | 413; readonly error: string };

/** Read the request body as a JSON object. An empty body counts as an empty object. */
async function readJsonObject(request: AgentRequest): Promise<ParsedBody> {
  if (Number(request.headers["content-length"] ?? 0) > MAX_REQUEST_BODY_LENGTH) {
    return { statusCode: 413, error: "The request body is too large." };
  }
  const text = request.body ?? (await request.readBody?.()) ?? "";
  if (text.length > MAX_REQUEST_BODY_LENGTH) {
    return { statusCode: 413, error: "The request body is too large." };
  }
  try {
    const input: unknown = text.trim() === "" ? {} : JSON.parse(text);
    if (typeof input === "object" && input !== null && !Array.isArray(input)) {
      return { input: input as Record<string, unknown> };
    }
  } catch {
    // Reported below, like any other body that is not a JSON object.
  }
  return { statusCode: 400, error: "The request body has to be a JSON object." };
}

/** Run a handler. Its error message may contain internals, so the agent does not see it. */
async function runHandler(name: string, run: () => Promise<unknown>): Promise<HandledResponse> {
  try {
    return jsonResponse(200, (await run()) ?? null);
  } catch (error) {
    console.error(`[@agent-friendly/core] Tool "${name}" failed:`, error);
    return errorResponse(500, "The tool failed.");
  }
}

function taskBody({ id, taskName, ...details }: Task): Record<string, unknown> {
  return { taskId: id, task: taskName, ...details };
}

function refusalResponse({ statusCode, error }: CallRefusal): HandledResponse {
  return errorResponse(statusCode, error);
}

function errorResponse(status: number, error: string): HandledResponse {
  return jsonResponse(status, { error });
}

function jsonResponse(status: number, body: unknown): HandledResponse {
  return {
    handled: true,
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
    contentType: "application/json",
  };
}
