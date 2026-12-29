/**
 * A JSON Schema v7 property definition, as used in tool input schemas.
 * We define a subset of JSON Schema v7 that covers the most common use cases
 * and is understood by Claude, GPT, and Gemini function-calling APIs.
 */
export type JsonSchemaType =
  | "string"
  | "number"
  | "integer"
  | "boolean"
  | "object"
  | "array"
  | "null";

/** A JSON Schema v7 property descriptor. */
export interface JsonSchemaProperty {
  readonly type: JsonSchemaType | readonly JsonSchemaType[];
  readonly description?: string;
  readonly default?: unknown;
  readonly enum?: readonly unknown[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly format?: string;
  readonly items?: JsonSchemaProperty;
  readonly properties?: Record<string, JsonSchemaProperty>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean | JsonSchemaProperty;
}

/** Full JSON Schema v7 object descriptor for a tool's input. */
export interface ToolInputSchema {
  readonly type: "object";
  readonly properties: Record<string, JsonSchemaProperty>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
}

/** Price of a tool. A tool without a price is free to call. */
export interface ToolPricingPolicy {
  readonly model: "per-request" | "free";
  /** USDC per call, e.g. 0.01. Required for "per-request". */
  readonly amount?: number;
}

/**
 * Describes a tool: a function of the site that agents can call.
 *
 * One definition drives several layers: the discovery manifests, input validation, the
 * trust tier check, the price, and the masking of personal data in the result.
 */
export interface ToolDefinition {
  /**
   * Stable machine-readable name, used in the endpoint URL and as the key in all manifests.
   * Letters, digits, "_" and "-" only. Example: "searchProducts"
   */
  readonly tool: string;

  /**
   * What the tool does, written for a language model: be specific about which input
   * produces which output.
   */
  readonly description: string;

  /**
   * Semantic version of the input schema. Increment the major version for incompatible
   * changes; old versions stay callable. Default: "1.0.0"
   */
  readonly version?: string;

  /**
   * JSON Schema (draft 7) of the input. Calls that do not match are rejected before the
   * handler runs. Without a schema, any JSON object is accepted.
   */
  readonly schema?: ToolInputSchema;

  /**
   * Whether the tool acts on data of a specific user. When true, calls need a valid
   * delegation token (Layer 8). Default: false
   */
  readonly tenantScoped?: boolean;

  /**
   * Fields of the result that are always masked, unless the delegation token reveals them.
   * Use dots for nested fields. Example: ["user.email", "phoneNumber"]
   */
  readonly piiFields?: readonly string[];

  /** Price per call. Requires `monetization.enabled`. */
  readonly pricing?: ToolPricingPolicy;

  /** Lowest trust tier that may call this tool. Default: "known-agent" */
  readonly minTier?: "known-agent" | "verified-agent";

  /** Tags for organizing tools in manifests. Example: ["catalog", "public"] */
  readonly tags?: readonly string[];
}
