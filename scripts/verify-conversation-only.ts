import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';
import { verifyDemoSession } from '../lib/session-auth';

async function main() {
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.match(
    getScenarioPrompt(config.id, { toolsEnabled: false }),
    /local fallback|no external HTTP tools/i,
  );
  assert.match(
    getScenarioPrompt(config.id, { toolsEnabled: true }),
    /Sandbox tools are enabled/i,
  );

  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(
    landing,
    /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/,
  );

  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalToolBaseUrl = process.env.SCENARIO_TOOL_BASE_URL;
  const originalLegacyOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;

  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;

  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return {
      start: async () => {
        starts += 1;
        return `agent-${starts}`;
      },
    };
  }) as unknown as typeof Agent.prototype.createSession;

  try {
    // 1. Local fallback on http://localhost without SCENARIO_TOOL_BASE_URL -> tools disabled cleanly.
    for (const legacyOrigin of [undefined, 'https://legacy-tools.example.test']) {
      delete process.env.SCENARIO_TOOL_BASE_URL;
      if (legacyOrigin) {
        process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = legacyOrigin;
      } else {
        delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
      }

      const response = await POST(
        new NextRequest('http://localhost/api/invite-agent', {
          method: 'POST',
          body: JSON.stringify({
            requester_id: 'voice-user',
            channel_name: 'voice-only-channel',
          }),
        }),
      );
      const result = await response.json();
      assert.equal(
        response.status,
        200,
        'Local conversation startup must succeed without HTTPS tool base URL: ' +
          JSON.stringify(result),
      );
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, false);
      assert.equal(actual.fillerWords, undefined);
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.deepEqual(
        (sessionOptions as { remoteUids: string[] }).remoteUids,
        ['voice-user'],
      );
      assert.equal(
        actual.instructions,
        getScenarioPrompt(config.id, { toolsEnabled: false }),
      );
    }

    // 2. HTTPS tool activation via SCENARIO_TOOL_BASE_URL -> 5 tools + signed X-Demo-Session + fillerWords.
    process.env.SCENARIO_TOOL_BASE_URL = 'https://hotel-tools.example.test';
    const httpsResponse = await POST(
      new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({
          requester_id: 'voice-user-https',
          channel_name: 'hotel-channel-https',
        }),
      }),
    );
    assert.equal(httpsResponse.status, 200);
    const httpsAgent = captured as unknown as Agent;
    assert.equal(httpsAgent.advancedFeatures?.enable_rtm, true);
    assert.equal(httpsAgent.advancedFeatures?.enable_tools, true);
    assert.equal(httpsAgent.fillerWords?.enable, true);
    assert.equal(httpsAgent.fillerWords?.trigger?.mode, 'fixed_time');
    assert.equal(
      httpsAgent.fillerWords?.trigger?.fixed_time_config?.response_wait_ms,
      1500,
    );
    assert.equal(httpsAgent.fillerWords?.content?.mode, 'static');
    assert.equal(
      httpsAgent.instructions,
      getScenarioPrompt(config.id, { toolsEnabled: true }),
    );

    const tools = httpsAgent.llm?.tools ?? [];
    assert.equal(tools.length, 5);
    assert.deepEqual(
      tools.map((t) => t.function.name),
      [
        'find_rooms',
        'quote_room',
        'reserve_room',
        'get_reservation',
        'cancel_reservation',
      ],
    );

    for (const tool of tools) {
      assert.equal(tool.type, 'function');
      assert.equal(tool.server.method, 'POST');
      assert.equal(
        tool.server.url,
        `https://hotel-tools.example.test/api/tools/${tool.function.name}`,
      );
      const token = tool.server.headers?.['X-Demo-Session'];
      assert.ok(token, 'Missing X-Demo-Session header on ' + tool.function.name);
      assert.ok(
        !/\{\{args\./.test(JSON.stringify(tool.server.headers)),
        'Headers must not contain {{args.*}} templates',
      );
      const claims = verifyDemoSession(
        token,
        process.env.NEXT_AGORA_APP_CERTIFICATE,
      );
      assert.notEqual(claims?.participantId, 'voice-user-https');
      assert.match(httpsResponse.headers.get('set-cookie') ?? '', new RegExp(`scenario-workspace-02=${claims?.participantId}\\.`));
      assert.equal(claims?.channelName, 'hotel-channel-https');
    }

    // 3. An incoming HTTPS request does not supply the tool origin.
    delete process.env.SCENARIO_TOOL_BASE_URL;
    const originHttpsResponse = await POST(
      new NextRequest('https://hotel-demo.example.test/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({
          requester_id: 'voice-user-origin',
          channel_name: 'hotel-channel-origin',
        }),
      }),
    );
    assert.equal(originHttpsResponse.status, 200);
    const originHttpsAgent = captured as unknown as Agent;
    assert.equal(originHttpsAgent.advancedFeatures?.enable_tools, false);
    assert.equal(originHttpsAgent.llm?.tools?.length ?? 0, 0);

    assert.equal(starts, 4);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalToolBaseUrl === undefined) {
      delete process.env.SCENARIO_TOOL_BASE_URL;
    } else {
      process.env.SCENARIO_TOOL_BASE_URL = originalToolBaseUrl;
    }
    if (originalLegacyOrigin === undefined) {
      delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    } else {
      process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalLegacyOrigin;
    }
  }

  console.log(
    'Local fallback + HTTPS tool activation contract checks passed: ' +
      config.id,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
