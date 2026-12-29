/**
 * @agent-friendly/cli — the commands as functions, for use in scripts.
 */
export { runInit } from "./commands/init.js";
export { runPreview } from "./commands/preview.js";
export { runTestDetection } from "./commands/test-detection.js";
export { checkSite, runValidate } from "./commands/validate.js";

export type { InitOptions } from "./commands/init.js";
export type { PreviewOptions } from "./commands/preview.js";
export type { TestDetectionOptions } from "./commands/test-detection.js";
export type { CheckResult } from "./commands/validate.js";
