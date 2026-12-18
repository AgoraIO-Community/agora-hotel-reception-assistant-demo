# Agora Hotel Reception Assistant Demo

## 1. Overview

Check every occupied night at the fictional Boston hotel, review an itemized ten-minute quote, and explicitly confirm a Sandbox reservation. Retain the receipt for lookup in the same browser.

## 2. Try the Demo

Select **Review quote** on a room card to check the selected dates and party against Sandbox inventory. Use **Find a reservation** to retrieve a saved receipt in this browser.

Run the app using [local setup](README.md#run-it). Choose `Talk to hotel reception`, allow microphone access and try:

- What time is check-in and breakfast?
- I am planning a family stay. Help me think through the room options.

After the assistant reads the current quote and asks its booking question, confirm by voice (say “Book” and the four digits if prompted) or on the quote card. Reload and look up the saved Sandbox reference in the same browser.

## 3. Architecture & Tech Stack

The browser and authenticated voice tools share the Next.js hotel endpoint. A signed guest cookie scopes each reservation. Agent invitations can issue a short-lived tool credential without contacting the database.

Next.js 16, React 19, TypeScript, agora-agents, Agora RTC/RTM and the adopted agent-ui components provide the existing voice lifecycle.

## 4. Prerequisites & Configuration

Use Node.js 24, pnpm 9.15.9 and an Agora project with RTC, Signaling and Conversational AI. Configure `env.local.example` in `.env.local`.

| Variable | Required | Exposure |
| --- | --- | --- |
| `NEXT_PUBLIC_AGORA_APP_ID` | Yes | Public; build and runtime |
| `NEXT_AGORA_APP_CERTIFICATE` | Yes | Server runtime only |

Use SQLite locally. Vercel requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for shared reservations. Set HOTEL_TOOL_ORIGIN to a public HTTPS origin reachable by Agora, or use the default VERCEL_URL. Keep credentials on the server. A storage outage pauses booking and lookup while hotel policy questions remain available.

## 5. Quick Start

~~~bash
pnpm install --frozen-lockfile
pnpm run doctor
pnpm run dev
~~~

Create .env.local from env.local.example only when absent, fill the two required values, and open http://localhost:3000. Keep existing credentials when reusing a checkout.

## 6. How It Works

The start action requests a combined RTC/RTM token and starts the managed Agent with only requester_id and channel_name. The assistant follows lib/agent-config.ts. The guest-scoped tools call the same booking service as the page.

See [current capabilities](README.md#what-you-can-do) for the conversation boundary and [verification guidance](AGENTS.md#verification-and-maintenance) for checks.

Each session ends automatically after 10 minutes; choose Start again to continue.

## 7. Customize for Your Business

Edit lib/agent-config.ts for the role, workflow, greeting and static public reference material. Edit lib/presentation.ts for the scenario entry and visible identity. Keep lib/runtime-profile.ts aligned with the invite route. The hotel booking adapter is in lib/hotel.

## 8. Deployment & Validation

Follow [deployment instructions](README.md#deployment). Run pnpm run verify; run pnpm run verify:docker separately when checking the container. Supply the public App ID at build and runtime and keep the App Certificate server-only.

Mocked startup and build checks do not establish real speech quality or hosted connectivity. Verify actual two-way speech, transcript, interruptions, error handling and clean stop with real project credentials.

## Usage FAQ

Choose FAQ in the header to read scenario-specific usage answers in a right-side drawer. It is available before starting a conversation and does not start a session.

## Start with Agora CLI

With Node.js 24, pnpm 9.15.9 and the authenticated Agora CLI, choose an existing project with RTC, Signaling and Conversational AI enabled. Replace `PROJECT_NAME` with its name.

```sh
agora init my-app --recipe agora-hotel-reception-assistant-demo --project "PROJECT_NAME"
cd my-app
pnpm install --frozen-lockfile
```

Keep the CLI-generated `.env.local`. Use SQLite locally and point `HOTEL_TOOL_ORIGIN` at your public HTTPS app origin for voice reservations. A signed browser session scopes each simulated stay. Run `pnpm run dev` and open http://localhost:3000.

For an embedded preview, append `?embed=true` and delegate microphone access with `allow="microphone"` on an HTTPS iframe. Start voice explicitly. End the session before leaving. If microphone permissions or storage are blocked, open the demo in a new tab.
