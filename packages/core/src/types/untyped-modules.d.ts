/** Declarations for the parts the SDK uses of dependencies that ship no types. */

declare module "@mixmark-io/domino" {
  const domino: { createDocument(html: string): Document };
  export default domino;
}

declare module "@joplin/turndown-plugin-gfm" {
  import type TurndownService from "turndown";
  export const gfm: TurndownService.Plugin;
}

declare module "picomatch/posix.js" {
  import picomatch from "picomatch";
  export default picomatch;
}
