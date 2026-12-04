import "dotenv/config";
import { createTogetherAgent } from "./agent.js";
import { createApp } from "./app.js";

const port = Number(process.env.PORT ?? 3000);
const clientOrigin = process.env.CLIENT_ORIGIN ?? "http://localhost:5173";

const app = createApp({ agent: createTogetherAgent(), clientOrigin });
// One proxy hop on Render, so the rate limit keys on the visitor's IP rather than the proxy's.
app.set("trust proxy", 1);

app.listen(port, () => {
  console.log(JSON.stringify({ event: "server_started", port, clientOrigin }));
});
