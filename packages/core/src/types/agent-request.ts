/**
 * Framework-agnostic representation of an incoming HTTP request.
 *
 * Framework adapters translate their native request objects into this shape
 * before passing them to the core pipeline. The core never imports framework types.
 */
export interface AgentRequest {
  /** HTTP method, uppercase (e.g., "GET", "POST"). */
  readonly method: string;
  /**
   * Absolute public URL including query string (e.g., "https://example.com/search?q=shoes").
   * Signature verification and generated links depend on the scheme and host being the
   * ones the client used.
   */
  readonly url: string;
  /** URL pathname as received. The pipeline normalizes it before matching rules. */
  readonly path: string;
  /**
   * All request headers as a plain object with lowercase keys.
   * Multiple values for the same header are joined with ", ".
   */
  readonly headers: Readonly<Record<string, string>>;
  /** Request body, when the adapter already has it as text. */
  readonly body: string | null;
  /** Reads the body on demand. Only called for tool endpoints. */
  readonly readBody?: () => Promise<string>;
  /** Parsed query string parameters. A repeated key keeps its last value. */
  readonly query: Readonly<Record<string, string>>;
  /** IP address of the client, or null if unknown. Used for rate limiting. */
  readonly ip: string | null;
}
