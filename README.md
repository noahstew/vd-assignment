# Trade-in Assistant

A chat assistant for a car dealership. It estimates what a shopper's current car might be worth as a trade-in, works out what they can afford, finds matching cars in inventory, and hands the lead to a salesperson.

**The model decides what to do. Code does all the math. A human approves anything binding.** All cars, prices and trade-in history are synthetic.

The site has three pages: **About** (`/`, the case study), **Demo** (`/demo`, the chat) and **Workflow** (`/workflow`, how it was built, generated from the repo).

- Design decisions: [docs/decisions.md](docs/decisions.md)
- Build log: [docs/build-log.md](docs/build-log.md)

## Run locally

Requires Node 20+.

```
npm install
cp .env.example .env      # then set TOGETHER_API_KEY and TOGETHER_MODEL
npm run dev               # API on :3000, client on :5173 (Vite proxies /api)
```

Other commands: `npm test` (unit tests), `npm run eval` (agent evals against the live model), `npm run build && npm start` (production build, API only), `npm run workflow` (regenerate `client/src/workflow.json` for the Workflow page; commit it before each deploy, since the host clones without full history).

## Deploy

The app runs on [Render](https://render.com) as two services, both defined in [render.yaml](render.yaml):

- **trade-in-agent-api**: the Express API, as a free web service. It sleeps when idle, and the first request after that takes up to a minute while it wakes. The client shows a banner until it's back.
- **trade-in-agent-client**: the React app, as a static site. It's always on.

Steps:

1. Push the repo to GitHub.
2. In Render, choose **New → Blueprint** and connect the repo. Render reads `render.yaml` and lists both services.
3. When Render asks for the `sync: false` values, enter:
   - `TOGETHER_API_KEY`: your Together AI key (API service).
   - `TOGETHER_MODEL`: the model id used in development (API service).
   - Leave `CLIENT_ORIGIN` and `VITE_API_URL` blank for now; neither URL exists until the first deploy.
4. After the first deploy, copy each service's URL from the dashboard (e.g. `https://trade-in-agent-api.onrender.com`):
   - On **trade-in-agent-client**, go to Environment and set `VITE_API_URL` to the API URL, without a trailing slash.
   - On **trade-in-agent-api**, go to Environment and set `CLIENT_ORIGIN` to the static site URL, exactly as the browser shows it: `https://`, no trailing slash.
   - Choose **Save, rebuild, and deploy** for both. The client must be rebuilt because Vite bakes `VITE_API_URL` into the bundle at build time.
5. Open the static site. The "server is starting up" banner may show first; once it says "Connected", try an example prompt.

Notes:

- Render only prompts for `sync: false` values when the Blueprint is first created. To change them later, edit them under the service's Environment tab.
- Leads are written to `data/leads.json` on the API's disk. Free-tier disks are wiped on every restart and redeploy, so leads don't persist. That's acceptable for a demo; production would use a database.
- Conversations are kept in the API's memory and are lost when it sleeps or redeploys. The client then starts a new conversation.
- Node is pinned by [.node-version](.node-version).
