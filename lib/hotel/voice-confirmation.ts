import { createHash } from 'node:crypto';
import { AgoraClient } from 'agora-agents';
import { ConvoAITokenBuilder } from 'agora-token';
import { TOKEN_LIFETIME_SECONDS } from '../agora';
import { hotelDatabase } from './database';
import { hotelAction } from './service';
import { result } from './model';
import { consentFromHistory, type HistoryMessage } from './consent';

const sessionKey = (token: string) => createHash('sha256').update(token).digest('hex');

export async function bindHotelCall(owner: string, token: string, agentId: string) {
  const db = await hotelDatabase();
  await db.batch([
    {sql:'DELETE FROM hotel_calls WHERE expires <= ?', args:[Date.now()]},
    {sql:'INSERT INTO hotel_calls (id,owner,agent,expires) VALUES (?,?,?,?)',
      args:[sessionKey(token), owner, agentId, Date.now() + TOKEN_LIFETIME_SECONDS * 1000]},
  ], 'write');
}

async function readHistory(agentId: string): Promise<HistoryMessage[]> {
  const appId = process.env.NEXT_PUBLIC_AGORA_APP_ID!;
  const certificate = process.env.NEXT_AGORA_APP_CERTIFICATE!;
  const client = new AgoraClient({
    appId, appCertificate: certificate,
    authToken: ConvoAITokenBuilder.buildToken(appId, certificate, 'history', '0', TOKEN_LIFETIME_SECONDS, TOKEN_LIFETIME_SECONDS),
  });
  // v3 GET /sessions/{id}/history returns committed user/assistant turns with Unix-ms speech timing.
  // It omits tool messages, so proofs that need a tool turn fail closed to the Confirm button.
  const history = await client.sessions.history({agentSessionId: agentId}, {timeoutInSeconds:4, maxRetries:0});
  if (history.agent_session_id !== agentId || !Array.isArray(history.items)) throw new Error('History unavailable');
  return history.items.map(({role, content, speech_started_ms, speech_ended_ms}) => ({
    role, content, speech_start_ms: speech_started_ms, speech_end_ms: speech_ended_ms,
  }));
}

// The model requests a check. Only the service-reported guest turn can authorize a write.
export async function confirmSpokenBooking(owner: string, token: string, historyFor = readHistory) {
  try {
    const current = await hotelAction(owner, {action:'viewStay'});
    const desk = current.desk;
    if (current.status !== 'quoted' || !desk?.quote) return current;
    const {rows} = await (await hotelDatabase()).execute({
      sql:'SELECT agent FROM hotel_calls WHERE id=? AND owner=? AND expires>?', args:[sessionKey(token),owner,Date.now()],
    });
    if (!rows.length) return result('unavailable','Voice confirmation is unavailable for this call. Use the confirmation button on the quote.');
    const agentId = String(rows[0].agent);
    const proof = consentFromHistory(await historyFor(agentId), agentId, desk);
    if (!proof) {
      return result('clarification', 'Voice confirmation could not be verified. Use the Confirm button on the quote card to complete this Sandbox reservation.', desk);
    }
    return await hotelAction(owner, {action:'reserve_room', confirmed:true, consent:proof,
      quoteId:desk.quote.id, confirmationId:desk.quote.confirmationId});
  } catch {
    return result('unavailable','Voice confirmation could not be verified. Use the Confirm button on the quote card if needed.');
  }
}
