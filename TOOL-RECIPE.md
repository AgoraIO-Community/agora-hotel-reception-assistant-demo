# Hotel reception: an executable tool recipe

The guest can compare rooms, review one room quote, book, retrieve the receipt and cancel. The hotel, inventory and reservations are fictional. No payment, PMS, external email or concierge service is connected.

## One owner for each action

```mermaid
sequenceDiagram
    participant Guest
    participant Agent as Agora voice agent
    participant Server as Next.js tool route
    participant Store as SQLite hotel stub
    participant UI as Hotel room desk
    Guest->>Agent: Find a room for these dates
    Agent->>Server: find_rooms(arguments)
    Server->>Store: Validate and read nightly stock
    Store-->>Server: Available room offers
    Server-->>Agent: Structured result
    Agent-->>Guest: Explain the returned options
    Guest->>Agent: Choose a room, then approve the quote
    Agent->>Server: quote_room, then reserve_room after approval
    Server->>Store: Persist quote, then atomically reserve
    Store-->>Server: Quote / reservation receipt
    Server-->>Agent: Structured result
    Agent-->>Guest: Explain the actual outcome
    UI->>Server: Poll /api/workspace while the call is active
    Server-->>UI: Same quote, receipt and inventory
```

`lib/agent-tools.ts` declares five synchronous HTTP functions for the managed LLM. `/api/tools/[tool]` validates the signed session and arguments, then calls `lib/hotel-store.ts`. The model receives the result through the managed tool execution flow. Tool-call IDs are echoed for correlation. The browser does not parse transcript text to create reservations. Its form controls are an additional manual path to the same store; they are useful for inspecting the demo without a call.

RTM carries transcripts and agent events. Business cards currently synchronize through three-second polling, not RTM business messages. A newly created voice quote becomes the visible quote; a replacement quote expires the prior one. Successful reservation removes the quote and displays its receipt.

## Tool contracts and replacement points

| Tool | Inputs | Result / UI outcome | Business system replacement |
| --- | --- | --- | --- |
| `find_rooms` | Dates, total guests, optional elevator preference | Suitable rooms, nightly availability and estimated room totals | PMS availability query |
| `quote_room` | Room type, dates, total guests | Five-minute itemized quote; no inventory hold | Rate/quote service |
| `reserve_room` | Quote ID, demo guest label, confirmation ID, retry key | Scoped receipt; decrements every occupied night once | Booking API |
| `get_reservation` | Reservation ID | The current participant's saved receipt and status | Reservation lookup |
| `cancel_reservation` | Reservation ID and confirmation ID | Cancelled receipt; restores stock once | Cancellation API |

One reservation covers one room and one to four guests, including an accompanying adult. The tool accepts total occupancy, not a full age/room allocation model. The prompt asks for appropriate occupancy and the server enforces capacity. Multi-room atomic bookings are outside this recipe.

Room quotes include room charges and 10% fictional tax. Breakfast is paid separately at the restaurant, following the configured adult/child policy, and is excluded from the room total. Legacy breakfast-inclusive pending quotes require a fresh quote; existing historical receipts are retained.

Keep these distinctions when replacing the store:

- A quote is not a booking. A quote expiry or sold-out result must lead to a new selection and approval, never an invented receipt.
- Reuse the confirmation and retry identifiers when retrying an uncertain submission. A changed quote or guest cannot reuse an old confirmation.
- Confirmation identifiers provide retry correlation; they are not independent proof of spoken consent. The model must request explicit approval of the current quote. Real transactional use needs stronger consent and identity rules.
- The signed browser cookie supplies the same participant scope as the signed voice callbacks. This is isolation for a demo, not customer authentication. Naming a guest does not authenticate them.
- SQLite is the persistence adapter. Keep the scoped result shapes and tool contract when substituting a PMS. Availability is shared by sessions using the same SQLite file; each participant can read only their own reservations.

## Run modes

Install using the README. No vendor account or database server is needed for the seeded SQLite store.

- **Local HTTP:** the room desk can search, quote, reserve, retrieve and cancel. Voice answers hotel questions but has no business tools. The call displays this mode and its greeting does not promise voice booking.
- **Voice tools:** set `SCENARIO_TOOL_BASE_URL` to a public HTTPS origin that reaches this same app/store. A tunnel to the local app is sufficient for development. Do not point it at a different deployment with unrelated cookies, signing secrets or data.
- **Persistent deployment:** use Node 24 with a writable persistent `SCENARIO_DB_PATH`, such as a mounted volume. An ephemeral/serverless filesystem is not durable hotel storage. Replacing SQLite for such deployments is a separate adapter task.

The setup flag confirms registration, not reachability. Verify that Agora can reach the HTTPS callback. The app never treats a transcript sentence as evidence that a reservation succeeded.

## Acceptance walkthrough

1. Start from a new browser session. Ask for two guests, two nights starting tomorrow, away from the elevator. Inspect `find_rooms` and the returned offers.
2. Select the twin room. Inspect `quote_room`, the exact dates and the room-only total on the visible card. Ask for a change before confirming; the prior quote must no longer book.
3. Confirm the revised quote with a fictional guest label. Match the returned reservation ID to the spoken result, visible receipt and inventory decrease.
4. Ask to look up that reservation. Cancel it after reviewing the terms. Check the same receipt becomes cancelled and each occupied night is restored once.
5. Retry confirmation/cancellation. Confirm no duplicate booking or double restoration. From another browser session, attempting that reservation ID must be denied.
6. Test an expired quote, a sold-out room, a callback failure and a UI refresh failure. The agent and UI must not announce an unverified success. For HTTP auth/conflict responses, record the provider's actual tool-result behavior instead of assuming it from local tests.

`pnpm run verify:domain` exercises the generated tool payload mappings against real route handlers and a temporary SQLite database, including scope isolation, stock contention, expiry, replay, quote replacement and workspace receipt parity. It does not exercise a real model, microphone, HTTPS callback or Agora tool-result delivery. Record live voice acceptance separately before presenting the recipe as verified end to end.
