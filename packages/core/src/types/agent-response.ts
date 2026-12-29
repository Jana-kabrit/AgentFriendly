/** A response that the pipeline sends itself, instead of the site's route handler. */
export interface HandledResponse {
  readonly handled: true;
  /** HTTP status code. */
  readonly status: number;
  /** Response headers, including Content-Type if there is a body. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
  /** Media type of the body without parameters, e.g. "text/markdown". */
  readonly contentType: string;
}
