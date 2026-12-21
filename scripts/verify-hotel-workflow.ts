import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { NextRequest } from 'next/server';
import { createClient } from '@libsql/client';
import { setupHotelDatabase, hotelDatabase } from '../lib/hotel/database';
import { ticket, cookieName, guest } from '../lib/hotel/access';
import { hotelAction } from '../lib/hotel/service';
import { consentFromHistory, validConsent, type HistoryMessage } from '../lib/hotel/consent';
import { bindHotelCall, confirmSpokenBooking } from '../lib/hotel/voice-confirmation';
import type { Desk, HotelResult } from '../lib/hotel/model';
import { getDemoDates } from '../lib/prompt-context';
import { POST } from '../app/api/hotel/route';

const origin = 'http://localhost';
function session() {
  const cookie = cookieName + '=' + ticket('guest');
  const owner = guest(new NextRequest(origin, { headers: { cookie } }))!;
  const agent = ticket('agent', owner);
  const call = async (input: Record<string, unknown>, asAgent = false) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', host:'localhost', origin };
    if (asAgent) headers.Authorization = 'Bearer ' + agent;
    else headers.Cookie = cookie;
    const response = await POST(new NextRequest(origin + '/api/hotel', {method:'POST', headers, body:JSON.stringify(input)}));
    return await response.json() as HotelResult;
  };
  return Object.assign(call,{owner,agent});
}

// Compare every short sequence against the booking rules. Derive expected writes from
// user intent and prior state, independently of the service's returned status.
async function verifyActionSequences() {
  const actions = ['clarify', 'correct', 'discard', 'originalConsent', 'currentConsent'] as const;
  const dates = getDemoDates('America/New_York');
  for (const first of actions) for (const second of actions) for (const third of actions) {
    const db = createClient({url:':memory:'});
    try {
      await setupHotelDatabase(db);
      const call = (input:Record<string,unknown>) => hotelAction('explorer', input, async()=>db);
      const found = await call({action:'find_rooms',checkIn:dates[1],checkOut:dates[5],party:'2+0',preference:'Family suite'});
      const start = (await call({action:'quote_room',offerId:found.desk!.offers[0].id})).desk!;
      let desk: Desk | undefined = start;
      let active = start.quote;
      let booked = false;
      const sequence = [first,second,third];
      for (const action of sequence) {
        if (action === 'clarify' || action === 'correct') {
          const response = await call({action:'revise_stay',revision:desk?.revision ?? start.revision,
            field:action === 'clarify' ? 'checkOut' : 'checkIn',previousChange:'replace',value:action === 'clarify' ? 'Saturday' : dates[2]});
          if (desk && !booked) {
            assert.equal(response.status,action === 'clarify' ? 'clarification' : 'quoted',sequence.join(','));
            desk = response.desk!;
            active = desk.quote;
          } else assert.equal(response.status,'changed');
        } else if (action === 'discard') {
          const response = await call({action:'discard_stay',revision:desk?.revision ?? start.revision});
          assert.equal(response.status,booked ? 'saved' : 'ready');
          if (!booked) {desk=undefined;active=undefined;}
        } else {
          const target = action === 'originalConsent' ? start.quote! : active ?? start.quote!;
          const response = await call({action:'reserve_room',quoteId:target.id,confirmationId:target.confirmationId,confirmed:true});
          const valid = target.id === active?.id;
          assert.equal(response.status,valid ? 'saved' : 'changed',sequence.join(','));
          if (valid) booked=true;
        }
        const stored=await db.execute('SELECT count(*) n FROM reservations');
        assert.equal(stored.rows[0].n,booked ? 1 : 0,sequence.join(','));
        const inventory=await db.execute("SELECT night,available FROM inventory WHERE room='family-suite'");
        for(const row of inventory.rows) {
          const occupied: boolean = booked && desk !== undefined && String(row.night) >= desk.stay.checkIn && String(row.night) < desk.stay.checkOut;
          assert.equal(row.available,occupied ? 1 : 2,sequence.join(','));
        }
      }
    } finally {db.close();}
  }
  console.log('125 three-action sequences passed with order and nightly stock assertions after each transition.');
}

async function main() {
  await verifyActionSequences();
  const dir = mkdtempSync(path.join(tmpdir(), 'hotel-flow-'));
  process.env.HOTEL_SESSION_SECRET = 'isolated-verification';
  delete process.env.TURSO_DATABASE_URL;
  delete process.env.TURSO_AUTH_TOKEN;
  delete process.env.VERCEL;
  process.env.HOTEL_SQLITE_FILE = path.join(dir,'test.sqlite');
  const db = await hotelDatabase();
  try {
    const a = session(), b = session();
    const dates = getDemoDates('America/New_York');
    const find = {action:'find_rooms', checkIn:dates[1], checkOut:dates[5], party:'2+0', preference:'Family suite'};
    const count = async () => (await db.execute('SELECT count(*) n FROM reservations')).rows[0].n;
    const stock = async () => (await db.execute("SELECT available FROM inventory WHERE room='family-suite' ORDER BY night")).rows.map(r=>r.available);
    const review = async (call:ReturnType<typeof session>, offerId:string) => {
      const reply = await call({action:'quote_room',offerId},true);
      assert.equal(reply.status,'quoted');
      assert.equal(reply.summary, 'Confirm booking ' + reply.desk!.quote!.voiceCode + '?');
      return reply.desk!;
    };
    const submit = (desk:Desk) => ({action:'reserve_room', confirmed:true, quoteId:desk.quote!.id, confirmationId:desk.quote!.confirmationId});
    const search = await a({...find,party:'2'},true);
    assert.deepEqual(search.desk!.stay.guests,[{adults:2,children:0}]);
    assert.deepEqual(search.desk!.offers.map(o=>o.room.id),['family-suite']);
    const original=await review(a,search.desk!.offers[0].id);
    const change = {action:'revise_stay',revision:original.revision,field:'checkOut',value:'Saturday'};
    const staleRevision = await a({...change, revision:search.desk!.revision},true);
    assert.equal(staleRevision.status,'changed');
    assert.equal(staleRevision.desk?.revision,original.revision);
    const pending=await a({...change, revision:staleRevision.desk!.revision},true);
    assert.equal(pending.status,'clarification');
    assert.equal((await a(submit(original))).status,'changed');
    const corrected=await a({...change,revision:pending.desk!.revision,field:'checkIn',value:dates[2],previousChange:'replace'},true);
    assert.equal(corrected.status,'quoted');
    const current=corrected.desk!;
    const currentQuestion = 'Confirm booking ' + current.quote!.voiceCode + '?';
    assert.equal(corrected.summary, currentQuestion);
    assert.equal(current.quote!.reviewQuestion, currentQuestion);
    assert.equal((await a({action:'view_stay'}, true)).summary, currentQuestion);
    const browserQuote = await a({action:'view_stay'});
    assert.match(browserQuote.summary, /expires at .*does not support cancellation/);
    assert.equal(browserQuote.desk?.quote?.id, current.quote!.id);
    assert.deepEqual(current.stay,{...original.stay,checkIn:dates[2]});
    assert.equal(current.quote!.room.id,'family-suite');
    assert.equal(browserQuote.desk!.quote!.totalCents, 82170);
    assert.equal('totalCents' in current.quote!, false);
    assert.ok('total' in current.quote! && current.quote!.total === '$821.70');
    assert.equal((await a({...change,value:dates[3]},true)).status,'changed');
    assert.equal((await a(submit(current),true)).status,'unauthorized');
    assert.equal((await b(submit(current))).status,'changed');
    assert.equal(await count(),0);
    const at = current.updatedAt;
    const code = current.quote!.voiceCode!;
    const turn=(role:string,content:string,delta=0):HistoryMessage=>({
      role,content,speech_start_ms:at+delta,speech_end_ms:at+delta+1,
    });
    const reviewTurn=turn('assistant','Confirm booking '+code+'?');
    const yes=turn('user','Yes, please.',2);
    assert.ok(consentFromHistory([reviewTurn, yes], 'agent-one', current));
    const explicit=turn('user','I confirm.',2);
    const explicitProof = consentFromHistory([reviewTurn, explicit], 'agent-one', current);
    assert.ok(explicitProof && validConsent(explicitProof));
    const polite = turn('assistant', 'Would you like to confirm booking ' + code + '?');
    assert.ok(consentFromHistory([polite, yes], 'agent-one', current));
    assert.ok(consentFromHistory([polite, explicit], 'agent-one', current));
    assert.equal(consentFromHistory([turn('assistant', 'Would you like to confirm your reservation?'), explicit], 'agent-one', current), undefined);
    assert.equal(consentFromHistory([turn('assistant', 'Confirm booking 0000?'), explicit], 'agent-one', current), undefined);
    assert.equal(consentFromHistory([turn('assistant', 'Confirm booking ' + code + ' or change dates?'), yes], 'agent-one', current), undefined);
    for(const history of [
      [turn('assistant','Two adults?'),yes], [reviewTurn,turn('user','Yes, two people. How much?',2)],
      [reviewTurn,turn('user','Do not book '+code,2)], [reviewTurn,turn('user','Book 0000',2)],
      [reviewTurn,{...yes,speech_end_ms:undefined}], [{...reviewTurn,speech_start_ms:at-1},yes],
    ]) assert.equal(consentFromHistory(history,'agent-one',current),undefined);
    // From hosted voice acceptance: the guest can speak over the end of playback.
    const playing = {...reviewTurn, speech_end_ms:at+8};
    assert.equal(consentFromHistory([playing,yes],'agent-one',current),undefined);
    const digits=['zero','one','two','three','four','five','six','seven','eight','nine'];
    const spokenDigits = [...code].map(c => digits[Number(c)]).join(' ');
    const spokenCode = 'Book ' + spokenDigits;
    assert.ok(consentFromHistory([playing,turn('user',spokenCode,2)],'agent-one',current));
    const naturalCodeDesk = {
      ...current,
      quote: { ...current.quote!, voiceCode: '1581', reviewQuestion: 'Confirm booking 1581?' },
    };
    const naturalReview = turn('assistant', 'Confirm booking 1581?');
    const naturalCode = turn('user', 'Book one thousand five hundred and eighty one', 2);
    const naturalProof = consentFromHistory([naturalReview, naturalCode], 'agent-one', naturalCodeDesk);
    assert.ok(naturalProof && validConsent(naturalProof));
    // The history API can merge short acknowledgments and the command into one guest turn.
    for (const text of [
      'Okay. So okay. ' + spokenCode + '.',
      'Okay. Book. ' + spokenDigits + '.',
      'Book ' + code.split('').join(' '),
      'Okay. ' + spokenCode + '.',
      'OK, please book ' + code + '.',
    ]) {
      const proof = consentFromHistory([playing, turn('user', text, 2)], 'agent-one', current);
      assert.ok(proof?.method === 'voice', text);
      assert.equal(proof.answer.text, 'book ' + code);
    }
    for (const text of [
      'Okay.', 'Okay. ' + code, 'Okay. Book 0000.', 'Okay, do not book ' + code,
      spokenCode + ' but wait.', 'Did you say ' + spokenCode + '?', 'Two ' + spokenDigits,
      'I confirm, but wait.', 'I confirm booking ' + code + ' and also change the dates.',
    ]) {
      assert.equal(consentFromHistory([reviewTurn, turn('user', text, 2)], 'agent-one', current), undefined, text);
    }
    const indirect=turn('assistant','For this quote, say Book '+code+'. Can I help with anything else?');
    assert.equal(consentFromHistory([indirect,yes],'agent-one',current),undefined);
    assert.ok(consentFromHistory([indirect,turn('user','Yes. Please book this stay.',2)],'agent-one',current));
    assert.equal(consentFromHistory([turn('assistant','Two people?'),turn('user',spokenCode,2)],'agent-one',current),undefined);
    await bindHotelCall(a.owner,a.agent,'agent-one');
    assert.equal((await confirmSpokenBooking(a.owner,a.agent,async()=>[turn('assistant','Two adults?'),yes])).status,'clarification');
    assert.equal((await confirmSpokenBooking(a.owner,b.agent,async()=>{throw Error('Unbound call');})).status,'unavailable');
    assert.equal((await confirmSpokenBooking(a.owner,a.agent,async()=>{throw Error('Provider offline');})).status,'unavailable');
    assert.equal(await count(),0);
    // The guest interrupts the retry before the assistant can repeat the digits.
    const clarification = await confirmSpokenBooking(a.owner, a.agent, async () => [
      reviewTurn, turn('user', code, 2),
    ]);
    assert.equal(clarification.status, 'clarification');
    assert.match(clarification.summary, /Confirm button on the quote card/);
    assert.doesNotMatch(clarification.summary, /say Book|try again|repeat/i);
    const repeatedFailure = await confirmSpokenBooking(a.owner, a.agent, async () => [reviewTurn, turn('user', 'Book 0000', 2)]);
    assert.match(repeatedFailure.summary, /Confirm button on the quote card/);
    assert.doesNotMatch(repeatedFailure.summary, /say Book|try again|repeat/i);
    const prompt = turn('assistant', 'Please say Book ' + code.split('').join(' ') + '.');
    const retry = { ...turn('assistant', 'To confirm your booking', 4), speech_end_ms: at + 7 };
    const command = turn('user', spokenCode, 6);
    const tool = { role: 'tool', content: JSON.stringify(clarification) };
    const previousTurns = [prompt, turn('user', code, 2), { role: 'assistant' }];
    const prior = [...previousTurns, tool];
    const evidence = [...prior, retry, command];
    for (const history of [
      [retry, command],
      [tool, retry, command],
      [{ ...prompt, speech_start_ms: at - 1 }, ...evidence.slice(1)],
      [...prior, retry, turn('user', 'Yes, please.', 6)],
      [...prior, retry, turn('user', 'Please book this stay.', 6)],
      [...prior, retry, turn('user', 'Book 0000.', 6)],
      [...prior, retry, turn('user', spokenCode, 8)],
      [...previousTurns, { role: 'tool', content: 'invalid' }, retry, command],
      [...previousTurns, { role: 'tool', content: JSON.stringify({ ...clarification, desk: original }) }, retry, command],
    ]) assert.equal(consentFromHistory(history, 'agent-one', current), undefined);
    const proof = consentFromHistory(evidence, 'agent-one', current);
    assert.ok(proof?.method === 'voice');
    assert.equal((await a({...submit(current),consent:proof})).status,'unauthorized');
    assert.equal(await count(),0);
    const receipt=await confirmSpokenBooking(a.owner,a.agent,async(id)=>{assert.equal(id,'agent-one');return evidence;});
    assert.equal(receipt.status,'saved');
    const ref=receipt.desk!.reference!;
    assert.equal((await confirmSpokenBooking(a.owner,a.agent,async()=>evidence)).desk?.reference,ref);
    assert.equal((await a({action:'discard_stay',confirmationId:current.quote!.confirmationId})).desk?.reference,ref);
    const audit=(await db.execute({sql:"SELECT json_extract(data,'$.consent.review.id') review, json_extract(data,'$.consent.answer.id') answer FROM reservations WHERE reference=?",args:[ref]})).rows[0];
    assert.equal(audit.review,'assistant-'+at);assert.equal(audit.answer,'user-'+(at+6));
    assert.equal((await a({action:'get_reservation',reference:ref},true)).desk?.reference,ref);
    assert.equal((await b({action:'get_reservation',reference:ref},true)).status,'not_found');
    assert.equal(await count(),1);

    // Another guest takes the remaining suite after a search but before a quote.
    const stay={...find,checkIn:dates[2],preference:'King bed'};
    const buyer=session();
    const bOffers=await b(stay,true);
    const last=bOffers.desk!.offers.find(o=>o.room.id==='family-suite')!;
    const buyerOffers=await buyer(stay,true);
    const bought=await review(buyer,buyerOffers.desk!.offers.find(o=>o.room.id==='family-suite')!.id);
    assert.equal((await buyer({...submit(bought),consent:{method:'button'}})).status,'saved');
    const lost=await b({action:'quote_room',offerId:last.id},true);
    assert.equal(lost.status,'sold_out');
    assert.deepEqual(lost.desk?.offers.map(o=>o.room.id),['standard-king']);
    assert.deepEqual((await b({action:'view_stay'},true)).desk,lost.desk);
    assert.equal((await b({action:'quote_room',offerId:last.id},true)).status,'changed');
    const alternative=await review(b,lost.desk!.offers[0].id);
    const hold = await b({...change,revision:alternative.revision},true);
    const extra = await b({...change,revision:hold.desk!.revision,field:'party',value:'1+0',previousChange:'keep'},true);
    assert.equal(extra.status,'clarification');
    assert.equal(extra.desk!.pendingChange!.field,'checkOut');
    const chosen = extra.desk!.pendingChange!.choices![1];
    const withBoth = await b({...change,revision:extra.desk!.revision,value:chosen},true);
    assert.equal(withBoth.status,'quoted');
    assert.equal(withBoth.desk!.stay.checkOut,chosen);
    assert.deepEqual(withBoth.desk!.stay.guests,[{adults:1,children:0}]);
    const before=await stock();
    const waiting=await b({...change,revision:withBoth.desk!.revision},true);
    assert.equal((await b({action:'discard_stay',revision:waiting.desk!.revision},true)).status,'ready');
    assert.equal((await b(submit(alternative))).status,'changed');
    assert.equal((await b({action:'view_stay'},true)).status,'ready');
    assert.equal(await count(),2);
    assert.deepEqual(await stock(),before);
    console.log('HTTP workflow passed: named room, superseded correction, guest-only consent, turn evidence, replay, lookup, conflict alternatives and abandonment.');
  } finally {
    db.close();
    rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
