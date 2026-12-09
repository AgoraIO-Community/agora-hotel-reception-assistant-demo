# Agora Hotel Reception Assistant Demo

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

A hotel reception voice AI demo built with Agora and Next.js. Explore a fictional Boston hotel, compare rooms, and walk through a simulated booking conversation.

Compare rooms at a fictional Boston hotel, review an itemized quote and save a Sandbox reservation. Use the same browser session to find or cancel the reservation by its reference.

**[Try the live demo →](https://agora-hotel-reception-assistant-dem.vercel.app/?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_live_demo_v1)**

**[Explore more voice AI demos on Agora Recipes →](https://recipes.agora.io/topics/popular-use-cases?utm_source=github&utm_medium=referral&utm_campaign=recipes_top10&utm_content=readme_topics_v1#recipes)**

[![Agora](https://img.shields.io/badge/Voice_AI-Agora-099DFD)](https://www.agora.io/en/products/conversational-ai-engine/)
[![Next.js](https://img.shields.io/badge/Next.js-black?logo=nextdotjs&logoColor=white)](https://nextjs.org/docs)
[![MIT License](https://img.shields.io/badge/License-MIT-green)](LICENSE)

[Features](#features) · [Tech stack](#tech-stack) · [Run locally](#run-locally) · [Deploy to Vercel](#deploy-to-vercel) · [How it works](#how-it-works) · [Customize](#customize) · [FAQ](#faq) · [More](#more)

<!-- Recipes URL: add the published Agora Recipes page URL here. -->
<!-- Video placement: add a linked cover image here once the actual demo video is ready. Show a guest comparing family room options, reviewing a two-night total, and explicitly confirming a simulated stay. Use a descriptive alt and public video URL. Verify playback or fallback links on GitHub and Recipes. -->

## Sandbox workflow

See [the tool recipe](TOOL-RECIPE.md) for the model → server tool → result → room-desk flow, each contract, replacement points and voice acceptance walkthrough. Five agent-callable tools search, quote, reserve, retrieve and cancel; their handlers share the same seeded SQLite store as the browser controls.

Use Node.js 24 and pnpm 9.15.9. Set `SCENARIO_DB_PATH` to a writable persistent volume path when deploying durable Sandbox records. Set `SCENARIO_TOOL_BASE_URL` to a reachable HTTPS origin serving the same workspace state for hosted agent tools. Local HTTP still supports form actions. Docker users can mount a volume at `/app/.scenario-data`. Vercel’s ephemeral filesystem does not provide durable SQLite storage.

<a id="what-you-can-do"></a>

## Features

- **Hotel questions:** ask about check-in, breakfast, room types, bedding, and configured hotel policies.
- **Room comparisons:** discuss your party size and preferences, such as separate beds or a family room.
- **Simulated stay:** choose dates and review an example room subtotal, tax, and total before confirming.
- **Plan changes:** revise the dates or room choice during the conversation and ask for an updated recap.
- **Voice and transcript:** follow the reception conversation through audio and live text.
- **Feedback:** after a call, tell us how it went and what you want to build. If the demo is not your use case, choose **Don't see your use case?** under the start button. For a self-hosted demo, configure delivery in `lib/submit-feedback.ts` to collect responses.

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

**Storage boundary:** this branch adds SQLite business state. The full booking recipe needs a writable persistent Node.js filesystem; Vercel does not provide that. Use a persistent Node/Docker deployment for these tool-backed reservations, or replace the store with a hosted adapter before choosing serverless deployment. The deployment button below is inherited from the voice template and does not provision durable business storage.

[![Import into Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAgoraIO-Community%2Fagora-hotel-reception-assistant-demo&env=NEXT_PUBLIC_AGORA_APP_ID%2CNEXT_AGORA_APP_CERTIFICATE&envDescription=Agora%20App%20ID%20and%20App%20Certificate%20from%20Agora%20Console.%20Enable%20Conversational%20AI%20for%20the%20project.&envLink=https%3A%2F%2Fdocs.agora.io%2Fen%2Fintroduction%2Fconsole-setup&project-name=agora-hotel-reception-assistant-demo&repository-name=agora-hotel-reception-assistant-demo)

1. Click the button to clone this repository into your Git account and import it into Vercel.
2. Select **Next.js** and Node.js 24.
3. Add `NEXT_PUBLIC_AGORA_APP_ID` and `NEXT_AGORA_APP_CERTIFICATE` under **Environment Variables**, then deploy.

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
  Agent -->|Five signed HTTP tools| Server
  Server <-->|Quotes and reservations| Store[Seeded SQLite hotel stub]
  Browser <-->|Room desk actions and state polling| Server
```

Next.js issues the browser tokens and manages Agent startup. The workspace and signed voice tools use the same SQLite Sandbox state. See [ARCHITECTURE.md](ARCHITECTURE.md) for details.

<a id="faq-and-limitations"></a>

## FAQ

### Do I need a reservation system to try this demo?

No. The demo includes example hotel information for a simulated booking conversation.

### How do I try a booking?

Tell the assistant your dates, party size, and room preferences. For example, ask for a room for two adults and a nine-year-old child for two nights starting tomorrow. Ask it to read back the dates and total before you confirm. With a reachable HTTPS tool origin configured, the agent saves the reservation through a tool and the room desk shows the same receipt. On local HTTP, use the desk controls; the voice session explains hotel policies but cannot book. Each quote covers one room; breakfast is paid separately and excluded from the room total.

### Why won’t it accept my dates or room choice?

The demo supports stays of 1–14 nights within its rolling 28-day window. Your party must fit the configured room capacity and sample availability. Ask for another date or room option if the choice does not fit.

### Why can’t I start a voice session?

Check browser microphone permission, the selected input device, and your Agora App ID, App Certificate, and Conversational AI access. Use localhost or HTTPS. Run `pnpm run doctor` for local configuration checks, then use the page’s error message to guide a retry.

### Can I save a copy of the conversation?

Yes. Open Inspector and select **Export session evidence** to download the current or latest call as JSON. Export it before starting another call or refreshing the page.

<a id="customize"></a>

### How do I make this demo more realistic?

Connect your own knowledge base and business services using [RAG](https://docs.agora.io/en/ai/build/custom-model-integration/custom-llm), [tool calling](https://docs.agora.io/en/ai/build/tools/custom-tools), or [MCP](https://docs.agora.io/en/ai/build/tools/mcp-tools). [Agent setup](app/api/invite-agent/route.ts) enables the scenario tool set when an HTTPS callback origin is available.

### How do I adapt this demo to my own use case?

Customize the agent’s prompt, business tools, and interface for your scenario.

## License and Attribution

Licensed under the [MIT License](LICENSE). Retain the [third-party notices](THIRD_PARTY_NOTICES.md).

## More

- **[Recipes](https://recipes.agora.io/):** Explore more Agora demos and integrations.
- **[Docs](https://docs.agora.io/en/ai):** Learn how to build and extend voice agents.
- **[Console](https://console.agora.io/):** Create projects and manage credentials and usage.
