import "dotenv/config";
import { createTogetherAgent } from "./agent.js";
import { createApp, normalizeOrigin } from "./app.js";

const DEV_CLIENT_ORIGIN = "http://localhost:5173";

const port = Number(process.env.PORT ?? 3000);
const configuredOrigin = process.env.CLIENT_ORIGIN?.trim();
if (!configuredOrigin) {
  console.warn(JSON.stringify({ event: "config_warning", message: `CLIENT_ORIGIN is not set; only ${DEV_CLIENT_ORIGIN} may call the API` }));
}
const clientOrigin = normalizeOrigin(configuredOrigin || DEV_CLIENT_ORIGIN);

const app = createApp({ agent: createTogetherAgent(), clientOrigin });
// One proxy hop on Render, so the rate limit keys on the visitor's IP rather than the proxy's.
app.set("trust proxy", 1);

app.listen(port, () => {
  console.log(JSON.stringify({ event: "server_started", port, clientOrigin }));
});
