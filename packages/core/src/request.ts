/**
 * Reduce a raw request path to the one canonical form that rules are written against:
 * percent-decoded, no duplicate slashes, no "." or ".." segments, no trailing slash.
 *
 * Without this, `/%61dmin/users` or `//admin/users` would slip past a rule for `/admin/**`
 * and still reach the admin route.
 */
export function normalizePath(rawPath: string): string {
  const segments: string[] = [];
  for (const segment of decodePath(rawPath).split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  return `/${segments.join("/")}`;
}

/** Decode each segment on its own, so one malformed escape does not disable decoding for the rest. */
function decodePath(rawPath: string): string {
  return rawPath
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}
