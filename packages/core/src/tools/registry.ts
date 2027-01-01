import { Validator } from "@cfworker/json-schema";

import { meetsMinimumTier } from "../access/policy-engine.js";

import type { AgentContext } from "../types/agent-context.js";
import type { ToolDefinition } from "../types/tool-definition.js";
import type { TrustTier } from "../types/trust-tier.js";
import type { Schema } from "@cfworker/json-schema";

/**
 * Layer 6 — Tool Registry
 *
 * Holds the tools and tasks a site offers to agents. It supplies definitions to the
 * discovery manifests and runs handlers after checking the caller and the input.
 *
 * A tool can have several versions. All of them stay callable; the highest one is used
 * when a call names none.
 */

/** Implementation of a tool. Its return value is sent to the agent as JSON. */
export type ToolHandler<
  Input extends Record<string, unknown> = Record<string, unknown>,
  Output = unknown,
> = (input: Input, context: AgentContext) => Promise<Output> | Output;

/** A registered tool with its handler. */
export interface RegisteredTool {
  readonly definition: ToolDefinition & { readonly version: string };
  readonly handler: ToolHandler;
}

/** A long-running operation that agents start and then poll for the result. */
export interface TaskHandlerDefinition {
  /** Same rules as a tool name. */
  readonly name: string;
  readonly description: string;
  readonly schema?: ToolDefinition["schema"];
  /** Lowest trust tier that may start this task. Default: "known-agent" */
  readonly minTier?: ToolDefinition["minTier"];
  readonly handler: ToolHandler;
}

/** What a tool or task demands of a call. */
export interface CallRequirements {
  readonly schema?: ToolDefinition["schema"] | undefined;
  readonly minTier?: ToolDefinition["minTier"] | undefined;
  readonly tenantScoped?: boolean | undefined;
}

/** Why a call was refused. */
export interface CallRefusal {
  readonly statusCode: 400 | 403 | 404;
  readonly error: string;
}

const DEFAULT_VERSION = "1.0.0";
const DEFAULT_MINIMUM_TIER: TrustTier = "known-agent";
const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

export class ToolRegistry {
  /** Tool name → versions, lowest version first. */
  private readonly tools = new Map<string, RegisteredTool[]>();
  private readonly tasks = new Map<string, TaskHandlerDefinition>();

  /** Register a tool. Registering the same name and version again replaces it. */
  register<Input extends Record<string, unknown>>(
    definition: ToolDefinition,
    handler: ToolHandler<Input>,
  ): void {
    const version = definition.version ?? DEFAULT_VERSION;
    assertValidName(definition.tool);
    if (!VERSION_PATTERN.test(version)) {
      throw new Error(`Tool "${definition.tool}": version "${version}" is not like "1.0.0"`);
    }

    const registeredTool: RegisteredTool = {
      definition: { ...definition, version },
      handler: handler as ToolHandler,
    };
    const otherVersions = (this.tools.get(definition.tool) ?? []).filter(
      (tool) => tool.definition.version !== version,
    );
    this.tools.set(
      definition.tool,
      [...otherVersions, registeredTool].sort((first, second) =>
        compareVersions(first.definition.version, second.definition.version),
      ),
    );
  }

  /** Register a task handler. */
  registerTask(task: TaskHandlerDefinition): void {
    assertValidName(task.name);
    this.tasks.set(task.name, task);
  }

  /**
   * Look up a tool. `version` is an exact version ("1.2.0") or a major version ("1"),
   * which selects the highest 1.x.x. Without it, the highest version is returned.
   */
  getTool(name: string, version?: string): RegisteredTool | null {
    const versions = this.tools.get(name) ?? [];
    const candidates = version
      ? versions.filter(
          ({ definition }) =>
            definition.version === version || definition.version.startsWith(`${version}.`),
        )
      : versions;
    return candidates.at(-1) ?? null;
  }

  /** Look up a task handler. */
  getTask(name: string): TaskHandlerDefinition | null {
    return this.tasks.get(name) ?? null;
  }

  /** The highest version of every tool, in registration order. */
  getAllTools(): readonly ToolDefinition[] {
    return [...this.tools.values()].flatMap((versions) => versions.at(-1)?.definition ?? []);
  }

  /** All task handlers, in registration order. */
  getAllTasks(): readonly TaskHandlerDefinition[] {
    return [...this.tasks.values()];
  }

  /** The highest version of every tool within one major version. */
  getToolsOfMajorVersion(majorVersion: number): readonly ToolDefinition[] {
    return [...this.tools.keys()].flatMap(
      (name) => this.getTool(name, String(majorVersion))?.definition ?? [],
    );
  }

  /** All versions of a tool, lowest first. */
  getToolVersions(name: string): string[] {
    return (this.tools.get(name) ?? []).map(({ definition }) => definition.version);
  }

  /** Check whether a caller may run a tool or task with this input. Returns null if so. */
  findRefusal(
    target: CallRequirements,
    input: Record<string, unknown>,
    context: AgentContext,
  ): CallRefusal | null {
    const requiredTier = target.minTier ?? DEFAULT_MINIMUM_TIER;
    if (!meetsMinimumTier(context.tier, requiredTier)) {
      return {
        statusCode: 403,
        error: `Requires trust tier "${requiredTier}". This request has "${context.tier}".`,
      };
    }
    if (target.tenantScoped && !context.tenantContext) {
      return {
        statusCode: 403,
        error: "Requires a delegation token in the X-Agent-Session header.",
      };
    }
    if (target.schema) {
      const { valid, errors } = new Validator(target.schema as Schema, "7").validate(input);
      if (!valid) {
        const details = errors.map(
          ({ instanceLocation, error }) => `${instanceLocation}: ${error}`,
        );
        return { statusCode: 400, error: `Invalid input. ${details.join(" ")}` };
      }
    }
    return null;
  }

  /** Remove all tools and tasks. */
  clear(): void {
    this.tools.clear();
    this.tasks.clear();
  }
}

function assertValidName(name: string): void {
  if (!NAME_PATTERN.test(name)) {
    throw new Error(`Invalid name "${name}": use letters, digits, "_" and "-" only`);
  }
}

function compareVersions(first: string, second: string): number {
  const secondParts = second.split(".").map(Number);
  const differences = first
    .split(".")
    .map((part, index) => Number(part) - (secondParts[index] ?? 0));
  return differences.find((difference) => difference !== 0) ?? 0;
}
