/** Middleware registered by the integration. The virtual module contains its configuration. */
import config from "virtual:agent-friendly/config";

import { createAgentFriendlyMiddleware } from "./middleware.js";

export const onRequest = createAgentFriendlyMiddleware(config);
