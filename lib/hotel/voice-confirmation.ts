import { createHash } from 'node:crypto';
import { AgoraClient, Area } from 'agora-agents';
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
    area: Area.US, appId, appCertificate: certificate,
    authToken: ConvoAITokenBuilder.buildToken(appId, certificate, 'history', '0', TOKEN_LIFETIME_SECONDS, TOKEN_LIFETIME_SECONDS),
  });
  const history = await client.agents.getHistory({appid:appId, agentId}, {timeoutInSeconds:4, maxRetries:0});
  if (history.agent_id !== agentId || !Array.isArray(history.contents)) throw new Error('History unavailable');
  return history.contents;
}

// The model requests a check. Only the service-reported guest turn can authorize a write.
export async function confirmSpokenBooking(owner: string, token: string, historyFor = readHistory) {
  try {
    const current = await hotelAction(owner, {action:'view_stay'});
    const desk = current.desk;
    if (current.status !== 'quoted' || !desk?.quote) return current;
    const {rows} = await (await hotelDatabase()).execute({
      sql:'SELECT agent FROM hotel_calls WHERE id=? AND owner=? AND expires>?', args:[sessionKey(token),owner,Date.now()],
    });
    if (!rows.length) return result('unavailable','Voice confirmation is unavailable for this call. Use the confirmation button on the quote.');
    const agentId = String(rows[0].agent);
    const proof = consentFromHistory(await historyFor(agentId), agentId, desk);
    if (!proof) {
      const instruction = desk.quote.voiceCode ? 'You can use the Confirm button on the quote card or say “Book ' + desk.quote.voiceCode.split('').join(' ') + '”.' :
        'Please confirm on the current quote card.';
      return result('clarification',instruction,desk);
    }
    return await hotelAction(owner, {action:'reserve_room', confirmed:true, consent:proof,
      quoteId:desk.quote.id, confirmationId:desk.quote.confirmationId});
  } catch {
    return result('unavailable','Voice confirmation could not be verified. Check the current stay and use the quote card if needed.');
  }
}
