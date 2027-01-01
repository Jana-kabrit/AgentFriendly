/**
 * Server middleware registered by the module. Nitro bundles this file into the server of
 * the application, where `#imports` is available.
 */
import { createH3Middleware } from "../server-middleware.js";

import { useRuntimeConfig } from "#imports";

export default createH3Middleware(useRuntimeConfig().agentFriendly);
