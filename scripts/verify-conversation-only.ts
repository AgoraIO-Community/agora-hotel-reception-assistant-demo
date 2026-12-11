import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cookieName, ticket } from '../lib/hotel/access';
import { Agent } from 'agora-agents';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConversationPanel, type ConversationPanelProps } from '../components/agent-ui/conversation-panel';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';

function verifyTranscript() {
  const render = (messages: ConversationPanelProps['messages'], voiceState: ConversationPanelProps['voiceState']) =>
    renderToStaticMarkup(createElement(ConversationPanel, {
      id: 'transcript-test', name: getScenarioPresentation().name, messages, voiceState, pending: false,
    }));
  for (const state of ['connecting', 'ready', 'ended'] as const) {
    assert.doesNotMatch(render([], state), /data-slot="message"/, `Empty ${state} transcript rendered a speaker message`);
  }
  const messages: ConversationPanelProps['messages'] = [
    {id: '1', role: 'agent', text: 'What dates are you considering?'},
    {id: '2', role: 'user', text: 'Friday for two nights.'},
  ];
  const transcript = render(messages, 'listening');
  assert.equal(transcript.split('data-slot="message"').length - 1, messages.length);
  for (const message of messages) assert.ok(transcript.includes(message.text));
}

async function main() {
  verifyTranscript();
  // The mocked invite binds a synthetic call. Keep it off any configured shared database.
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  delete process.env.VERCEL;
  const temp = mkdtempSync(join(tmpdir(), 'hotel-invite-'));
  process.env.HOTEL_SQLITE_FILE = join(temp, 'test.sqlite');
  process.once('exit', () => rmSync(temp, {recursive:true,force:true}));
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.match(getScenarioPrompt(), /Hotel tools are unavailable in this call/);
  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalOrigin = process.env.HOTEL_TOOL_ORIGIN;
  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;
  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return { start: async () => { starts += 1; return 'conversation-only-agent'; } };
  }) as unknown as typeof Agent.prototype.createSession;
  try {
    for (const origin of [undefined, 'https://legacy-tools.example.test']) {
      if (origin) process.env.HOTEL_TOOL_ORIGIN = origin;
      else delete process.env.HOTEL_TOOL_ORIGIN;
      const browserCookie = ticket('guest');
      const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST', headers: {cookie: cookieName+'='+browserCookie},
        body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'voice-only-channel' }),
      }));
      const result = await response.json();
      assert.equal(response.status, 200, 'A voice conversation must start without a business session: ' + JSON.stringify(result));
      assert.equal(result.agent_id, 'conversation-only-agent');
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, Boolean(origin));
      assert.deepEqual((actual.llm?.tools ?? []).map(t => t.function.name), origin ? ['resolve_stay_date','find_rooms','revise_stay','quote_room','confirm_spoken_booking','view_stay','discard_stay','get_reservation'] : []);
      assert.deepEqual((sessionOptions as { remoteUids: string[] }).remoteUids, ['voice-user']);
      assert.equal(actual.instructions, getScenarioPrompt(config.id, Boolean(origin)));
    }
    assert.equal(starts, 2);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalOrigin === undefined) delete process.env.HOTEL_TOOL_ORIGIN;
    else process.env.HOTEL_TOOL_ORIGIN = originalOrigin;
  }
  console.log('Voice startup with and without authenticated HTTPS hotel tools passed: ' + config.id);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
