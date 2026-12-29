# Agora Hotel Reception Assistant Demo

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A hotel reception voice AI demo built with Agora and Next.js. Explore a fictional Boston hotel, compare rooms, and walk through a simulated booking conversation.

**[Try the live demo →](https://agora-hotel-reception-assistant-dem.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Explore more voice AI demos on Agora Recipes →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[Features](#features) · [Tech stack](#tech-stack) · [Run locally](#run-locally) · [Deploy to Vercel](#deploy-to-vercel) · [How it works](#how-it-works) · [Customize](#customize) · [FAQ](#faq) · [More](#more)

<!-- Recipes URL: add the published Agora Recipes page URL here. -->
<!-- Video placement: add a linked cover image here once the actual demo video is ready. Show a guest comparing family room options, reviewing a two-night total, and explicitly confirming a simulated stay. Use a descriptive alt and public video URL. Verify playback or fallback links on GitHub and Recipes. -->

<a id="what-you-can-do"></a>

## Features

- **Room cards:** choose dates and guests, then select **Review quote** to check availability. During a call, use the Rooms, Quote or Receipt tab on mobile. **Find a reservation** retrieves a reference in the same browser.
- **Hotel questions:** ask about check-in, breakfast, room types, bedding, and configured hotel policies.
- **Room comparisons:** discuss your party size and preferences, such as separate beds or a family room.
- **Simulated stay:** choose dates and review an example room subtotal, tax, and total before confirming.
- **Plan changes:** revise the dates or room choice during the conversation and ask for an updated recap.
- **Voice and transcript:** follow the reception conversation through audio and live text.
- **Contextual voice prompts:** after a completed turn, see a state-aware **Try saying** example while the microphone is ready. Cycling the example only changes its text.
- **Feedback:** after a call, tell us how it went and what you want to build. When you open the demo directly, you can also choose **Don't see your use case?** under the start button. The embedded preview hides that link. For a self-hosted demo, configure delivery in `lib/submit-feedback.ts` to collect responses.

## Tech Stack

- **Frontend:** Next.js, React, TypeScript.
- **Voice AI:** Agora Conversational AI, Agents SDK, RTC and RTM.
- **Models:** Deepgram STT, OpenAI LLM, MiniMax TTS.

<a id="quick-start"></a>
<a id="run-it"></a>
<a id="try-it"></a>
<a id="conversation"></a>

## Getting Started

### Create with npm

Use Node.js 24 to create a complete editable project:

```bash
npx agora-hotel-reception-assistant-demo@latest my-app
cd my-app
```

Then follow the installation and configuration steps below. The destination must be new or empty; the creator does not install dependencies or configure credentials. `@latest` uses the latest published version, which may differ from this repository. Maintainers: see [npm releases and Vercel automation](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/blob/main/docs/npm-release.md).

### Run Locally

You need Node.js 24, pnpm 9.15.9, and an [Agora project](https://console.agora.io/) with Conversational AI enabled.

**1. Install and configure**

Clone or download this repository, then open a terminal in its directory.

```bash
pnpm install --frozen-lockfile

if [ ! -f .env.local ]; then
  cp env.local.example .env.local
fi
```

The first local install records its start time in `.agora-demo-install-time`. pnpm writes it before dependency resolution. With `npm install`, the install script reads the npm process start time when available. Reinstalling preserves the original value.

Create or select a project in [Agora Console](https://console.agora.io/). Open **Manage credentials** and copy its **App ID** and **Primary certificate** into `.env.local` ([instructions](https://docs.agora.io/en/introduction/console-setup)):

```dotenv
NEXT_PUBLIC_AGORA_APP_ID=your_agora_app_id
NEXT_AGORA_APP_CERTIFICATE=your_agora_app_certificate
```

You don’t need separate API keys for the default speech and language models. Put the App Certificate in `.env.local` and never expose it in browser code.

See [env.local.example](env.local.example) for the configuration template.

**2. Start the app**

```bash
pnpm run doctor
pnpm run dev
```

Open [http://localhost:3000](http://localhost:3000), choose **Talk to hotel reception**, and allow microphone access. Ask the assistant to summarize the conversation if needed, then click the hang-up button (**End session**).

Each session ends automatically after 10 minutes; choose Start again to continue.

<a id="deployment"></a>

### Deploy to Vercel

Use SQLite locally. Vercel requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for shared reservations. Set HOTEL_TOOL_ORIGIN to a public HTTPS origin reachable by Agora, or use the default VERCEL_URL. Keep credentials on the server. A storage outage pauses booking and lookup while hotel policy questions remain available. Local SQLite defaults to .scenario-data/hotel.sqlite. In Docker mount /app/.scenario-data on a writable volume.

[![Import into Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-hotel-reception-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-hotel-reception-assistant-demo&repository-name=agora-hotel-reception-assistant-demo)

1. Click the button to clone this repository into your Git account and import it into Vercel.
2. Select **Next.js** and Node.js 24.
3. Add `NEXT_PUBLIC_AGORA_APP_ID` and `NEXT_AGORA_APP_CERTIFICATE` under **Environment Variables**. Add both Turso values for shared reservations and check that the public tool origin is reachable before deploying.

The maintained Community demo uses GitHub Actions for production deployment after verification. README/documentation-only updates do not deploy; application, asset, dependency and build configuration changes on `main` do. See [maintainer deployment setup](https://github.com/AgoraIO-Community/agora-hotel-reception-assistant-demo/blob/main/docs/npm-release.md#production-website-deployment-with-github-actions) for credentials, path filters and manual deployment. The production workflow runs only in the Community repository.

## How It Works

1. **Start a conversation:** Choose **Talk to hotel reception** and allow microphone access.
2. **Plan your stay:** Share your dates, party size, and room preferences.
3. **Compare rooms:** Review the example rooms, policies, and total price.
4. **Confirm the simulation:** Check the stay details and confirm or revise the simulated booking.

### Architecture

```mermaid
flowchart TB
  Browser[Browser voice workspace] <-->|Audio over RTC| Agent[Agora voice AI Agent]
  Agent -->|Transcript and events over RTM| Browser
  Browser -->|Start and stop requests| Server[Next.js server]
  Server -->|RTC and RTM tokens| Browser
  Server -->|Start and stop| Agent
  Reference[Bundled scenario reference] -->|Prompt context| Server
```

Next.js issues browser tokens and supplies the scenario instructions when starting the Agora Agent. Conversation behavior is prompt-driven; no live business system is connected. See [ARCHITECTURE.md](ARCHITECTURE.md) for details.

<a id="faq-and-limitations"></a>

## FAQ

### Do I need a reservation system to try this demo?

No. The demo includes example hotel information for a simulated booking conversation.

### How do I try a booking?

Tell the assistant your dates, party size, and room preferences. For example, ask for a room for two adults and a nine-year-old child for two nights starting tomorrow. The assistant reads back the stay and asks the booking question for that quote. Reply to the booking question. If asked, say “Book” followed by the four digits the assistant gives you or select **Confirm Sandbox reservation** on the quote card. The Sandbox receipt can be retrieved after reload in the same browser. A lost confirmation response can be checked before retrying.

### Why won’t it accept my dates or room choice?

The demo supports stays of 1–14 nights within its rolling 28-day window. Your party must fit the configured room capacity and sample availability. Ask for another date or room option if the choice does not fit.

### Why can’t I start a voice session?

Check browser microphone permission, the selected input device, and your Agora App ID, App Certificate, and Conversational AI access. Use localhost or HTTPS. Run `pnpm run doctor` for local configuration checks, then use the page’s error message to guide a retry.

### Can I save a copy of the conversation?

Yes. Open Inspector and select **Export session evidence** to download the current or latest call as JSON. Export it before starting another call or refreshing the page.

<a id="customize"></a>

### How do I make this demo more realistic?

Connect your own knowledge base and business services using [RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm), [tool calling](https://docs.agora.io/en/ai/build/tools/custom-tools), or [MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools).

### How do I adapt this demo to my own use case?

Customize the agent’s prompt, business tools, and interface for your scenario.

## License and Attribution

Licensed under the [MIT License](LICENSE). Retain the [third-party notices](THIRD_PARTY_NOTICES.md).

## More

- **[Recipes](https://recipes.agora.io/):** Explore more Agora demos and integrations.
- **[Docs](https://docs.agora.io/en/ai):** Learn how to build and extend voice agents.
- **[Console](https://console.agora.io/):** Create projects and manage credentials and usage.

## Start with Agora CLI

With Node.js 24, pnpm 9.15.9 and the authenticated Agora CLI, choose an existing project with RTC, Signaling and Conversational AI enabled. Replace `PROJECT_NAME` with its name.

```sh
agora init my-app --recipe agora-hotel-reception-assistant-demo --project "PROJECT_NAME"
cd my-app
pnpm install --frozen-lockfile
```

Keep the CLI-generated `.env.local`. Use SQLite locally and point `HOTEL_TOOL_ORIGIN` at your public HTTPS app origin for voice reservations. A signed browser session scopes each simulated stay. Run `pnpm run dev` and open http://localhost:3000.

For an embedded preview, append `?embed=true` and delegate microphone access with `allow="microphone"` on an HTTPS iframe. Start voice explicitly. End the session before leaving. If microphone permissions or storage are blocked, open the demo in a new tab.
