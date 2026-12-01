import { prisma } from "../../lib/prisma.js";
import { registerDispatcherTask } from "../omnichannel/dispatcher.js";
import { runWorkflowWorker } from "./engine.js";

// Every dispatcher tick: turn new business events into runs, then run what's due.
registerDispatcherTask("workflows", async () => {
  await runWorkflowWorker(prisma);
});
