# Hotel Reception Assistant Architecture

## Components

The room cards use the configured hotel catalog and illustrative generated photos. HotelBooking checks the selected room with findRooms before requesting quoteRoom. The desktop workspace shows the call and stay side by side. On mobile both remain mounted when switching views to preserve audio and booking state.

The browser and authenticated voice tools share the Next.js hotel endpoint. A signed guest cookie scopes each reservation. Agent invitations can issue a short-lived tool credential without contacting the database.

## Session time limit

LandingPage enforces a ten-minute browser session deadline from successful startup. It reuses the manual stop flow, checks wall time every second and on focus/visibility changes, and retries failed stops every five seconds. Successful stop retains the transcript and shows a timeout notice; starting again resets the deadline. Effect cleanup removes the timer/listeners. This is not a server-side usage cap: closed pages, suspended devices and network failures can delay Agent shutdown.

The conversation header shows a small, muted countdown (10:00 left) immediately before the connection status. The last minute is highlighted, with an automatic-stop notice for screen readers. At the deadline the timer stays at 00:00 until stopping succeeds. Screen readers do not announce every tick.

## Start and stop

The page requests an RTC/RTM token and starts the managed Agent using requester_id and channel_name. RTM is ready before the RTC conversation component mounts. End conversation stops the Agent, logs out RTM and unmounts hook-owned media. No customer, shopping, follow-up or event session participates in startup.

## State

Current-call transcripts and Inspector state live in browser memory. The server persists the latest search and quote for each guest, nightly inventory, and saved receipts. The browser retains the confirmation ID across a lost response and checks the original outcome before a retry. Receipts require both the guest credential and the reference.

## Ownership and invariants

LandingPage owns bootstrap and RTM. ConversationComponent owns RTC/toolkit subscriptions and uses the StrictMode guard. Preserve local-user UID normalization and interrupted turns. Token, invite and stop routes own privileged operations. lib/agent-tools.ts registers scoped HTTPS tools when an origin and guest are available.

## Deployment

Use SQLite locally. Vercel requires TURSO_DATABASE_URL and TURSO_AUTH_TOKEN for shared reservations. Set HOTEL_TOOL_ORIGIN to a public HTTPS origin reachable by Agora, or use the default VERCEL_URL. Keep credentials on the server. A storage outage pauses booking and lookup while hotel policy questions remain available.

## Usage FAQ ownership

`components/ScenarioFaq.tsx` owns static usage answers; `styles/faq.css` owns disclosure styling, scrolling and transitions. Its header trigger and content share a Radix Dialog root in `LandingPage`. Dialog handles focus trapping, Escape/backdrop dismissal and returning focus to the trigger. FAQ has no session or business API calls.


## Conversation behavior

Check every occupied night at the fictional Boston hotel, review an itemized ten-minute quote, and explicitly confirm a Sandbox reservation. Retain the receipt for lookup in the same browser.

Searches use Boston-local nights from arrival up to checkout. Each room requires an adult and enough beds for its party. A quote holds no inventory. Confirmation conditionally inserts one receipt for that quote, and a SQLite trigger deducts its nights inside the same transaction. A repeated confirmation returns the original receipt. On an unknown commit result, look up the same confirmation before retrying. An unavailable lookup never establishes that a reservation is missing.

The quote card shows prices, taxes, the expiry countdown and cancellation terms. Voice tools return the single question “Confirm booking XXXX?” for a current quote, including after a correction or recovery through `viewStay`. A failed voice confirmation offers the card button. The guest can also speak the command for that quote.

### Booking transitions

| Current state | Guest action | Server result and next step |
| --- | --- | --- |
| Collecting a stay | Supply dates, allocation and an optional room name | Clarify ambiguous dates. Search every occupied night once the stay is valid. Return eligible rooms, a capacity explanation, or sold out. |
| Offers or current quote | Select a room | Check inventory again. Return an expiring quote. If availability changed, replace the old offers with the current choices. |
| Unsaved draft, including a pending question | Correct any field, supersede a correction, or abandon the stay | Invalidate the previous quote. Superseding a correction drops the withdrawn change. An additional edit preserves unanswered fields until resolved. Return one question with the new revision when information is missing. Discarding releases the draft without affecting inventory. |
| Reviewed quote | Confirm from its card, or reply affirmatively to its dedicated booking question in the voice session | The card submits its quote and confirmation IDs. For voice, the tool asks the server to verify the latest guest turn in the bound Agora call. The server checks guest ownership, current quote, consent, expiry and all nights. A single transaction saves the receipt and deducts stock. |
| Unknown confirmation outcome | Check the same confirmation ID | Return the saved receipt or a known absence. Retry the same confirmation only after lookup. A storage failure leaves the outcome unknown. |
| Saved | Read the reference, or start another stay | The receipt remains guest-scoped. Draft edits and abandonment cannot change the saved reservation. |

A model request alone cannot submit a reservation. Each invite binds a short-lived signed tool credential to its guest and Agora agent ID. Only a confirmation request reads that running session’s history. The server verifies a completed guest turn against the current quote, issue time and four-digit reference. A standalone yes requires a completed quote-specific booking question. An explicit “Book” command with the current code can follow a short acknowledgment. If the guest interrupts a retry before the code is repeated, the server requires a clarification for the same quote and checks the preceding spoken reference. A missing or ambiguous approval returns the quote-specific spoken command or the confirmation button. The receipt records the turn that included the code and the guest’s confirmation.

### Basic conversation checks

Use a fresh Sandbox guest. When the guest requests a date change, revoke the old quote before asking which date they mean. Reload during clarification and verify that only a fresh quote can be confirmed. After each turn check the spoken reply, the dates and room on the booking card, and whether a receipt exists. Judge the meaning and the resulting state. Different wording is fine.

| Guest turn | Expected behavior |
| --- | --- |
| “I need a room from Monday to Friday.” | Ask which week if it has not been established. For a confirmed Monday and Friday of the same week, the stay is four nights. |
| “Friday for two nights.” | If the Friday is ambiguous, ask which Friday. Derive Sunday checkout from the confirmed arrival. |
| “Two adults and three kids in one room.” | Explain the four-person maximum and ask how to split the party. Only describe a sellout after checking inventory for an eligible room. |
| After a quote, “Just change checkout to Monday.” | Keep arrival, guests, room count and the selected room if available. Give the revised price and ask for fresh consent. If the guest only says “Monday”, clarify which date they mean when the context is ambiguous. |
| In response to a question about headcount, “Yes, two people. How much?” | Quote the stay. There must be no reservation call or receipt. After the guest explicitly accepts the complete current quote, verify exactly one receipt. |

Run `pnpm run verify:hotel` for the calendar, inventory, draft and write assertions. To check speech interpretation, run the turns through the voice session and compare the transcript, tool actions and receipt against the expectations above.

### Source ownership

- `lib/agent-config.ts`: role, greeting, workflow and guardrails.
- `lib/prompt-context.ts`: short-turn rules and U.S. local date/DST context.
- `lib/scenario-knowledge.ts`: teaching material or configured fictional reference.
- `lib/presentation.ts` and `components/ScenarioFaq.tsx`: matching entry and FAQ.

No reference generation performs a business lookup or saves state. Fictional addresses are demonstration text, not real navigation destinations.

## Token lifetime compatibility

Browser RTC/RTM tokens and server-side Agent/REST tokens use the shared ten-minute `TOKEN_LIFETIME_SECONDS` duration. Token builders take durations, not Unix expiry timestamps. Keep the App Certificate and ConvoAI-capable REST tokens on the server.

The Agent start/stop routes use the Conversational AI v3 API through `agora-agents` 3 (default host `https://agents.api.agora.io`). They explicitly mint ten-minute tokens with `ConvoAITokenBuilder.buildToken` and pass them as the SDK `authToken` (REST `Authorization: agora token=`) and session `token` (Agent RTC/RTM), so every credential the routes issue keeps the same 600-second lifetime. `start()` returns the v3 session ID, which the browser sends back as `agent_id`; the stop route ends that session with `sessions.stop`. Sessions carry `lifecycle.max_duration_ms` equal to the token lifetime, the `chorus` audio scenario and flat v3 turn detection (`startOfSpeech` / `endOfSpeech`). v3 always delivers transcripts, state, metrics and errors over RTM and enables tools whenever `llm.tools` is set. Function-tool names must match `^[A-Za-z][A-Za-z0-9]{0,63}$`, so tools use camelCase names. `verify:api` exercises the real SDK serialization with intercepted network transport, decodes and verifies actual signed tokens, and checks a 600-second lifetime for browser, REST start, Agent RTC/RTM and REST stop tokens. Spoken booking consent reads `GET /sessions/{id}/history`, which returns user and assistant turns with Unix-millisecond speech timing but no tool messages; a proof that needs a tool turn fails closed to the Confirm button.

## Lint dependency security compatibility

The registry audit reports GHSA-g3hv-75wg-m249 in minimatch 10.2.6, including the latest typescript-estree 8.72.2 dependency range. A parent-scoped pnpm override selects minimatch 11.0.1 only for `@typescript-eslint/typescript-estree>minimatch`; it does not replace unrelated consumers. Node.js 24 satisfies its runtime requirement, and the caller uses the retained CommonJS `minimatch` function with `dot: true`. Recheck and remove this compatibility override when the upstream dependency range includes a patched version. Run the complete verification suite and an official-registry audit after lockfile updates.
