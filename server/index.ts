import "dotenv/config";
import express from "express";

const app = express();
const port = Number(process.env.PORT ?? 3000);

// Answers without touching the model so the host and client can check liveness cheaply.
app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.listen(port, () => {
  console.log(JSON.stringify({ event: "server_started", port }));
});
