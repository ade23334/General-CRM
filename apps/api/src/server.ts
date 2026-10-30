import { app } from "./app.js";
import { env } from "./config/env.js";
import { startDispatcher } from "./modules/omnichannel/dispatcher.js";

app.listen(env.PORT, () => {
  startDispatcher();
  console.log(`API listening on http://localhost:${env.PORT}`);
});
