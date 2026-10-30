import { router } from "../../trpc/trpc.js";
import { broadcastsRouter } from "./broadcasts.router.js";
import { inboxRouter } from "./inbox.router.js";

export const omnichannelRouter = router({
  inbox: inboxRouter,
  broadcasts: broadcastsRouter,
});
