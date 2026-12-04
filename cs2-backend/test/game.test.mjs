import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';
import { DAY, HOUR, correctGuess, dailySequence, firstPair, nextIndex } from '../src/engine.mjs';
import { joinMarket, selectCatalogue } from '../scripts/sync.mjs';
import { database } from './local-db.mjs';

const origin = 'http://localhost:8788';
const api = 'http://localhost:8787';
const marketImage = 'https://community.akamai.steamstatic.com/economy/image/render_stub';
const token = 'test-only';
const items = Array.from({ length: 28 }, (_, index) => ({
  id: 'skin-' + index, base: 'base-' + index, name: 'Market name ' + index,
  cents: (index + 1) * 330, quantity: 4, weapon: index % 4 ? 'AK-47' : 'Knife',
  finish: 'Finish ' + index, wear: 'Factory New', rarity: 'Covert', color: '#FA3244',
  image: marketImage + '/512fx384f', variant: null, stattrak: false, souvenir: false,
  category: index % 4 ? 'Rifles' : 'Knives',
}));

async function harness() {
  const { binding: DB, sqlite } = database();
  const env = { DB, SITE_ORIGIN: origin, SYNC_TOKEN: token, MIN_SKINS: '2' };
  async function request(path, body, { cookie, authorization, site = origin } = {}) {
    const headers = { Origin: site };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (authorization) headers.Authorization = authorization;
    const response = await worker.fetch(new Request(api + path, {
      headers, method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json(), cookie: response.headers.get('Set-Cookie')?.split(';')[0] };
  }
  const publish = (catalogue = items, sourceUpdated = Date.now() - 1000) =>
    request('/sync', { catalogue, sourceUpdated }, { authorization: 'Bearer ' + token });
  assert.equal((await publish()).body.published, true);

  async function guest() {
    const cookie = (await request('/stats')).cookie;
    return (path, body) => request(path, body, { cookie });
  }
  return { request, publish, guest, sqlite };
}

function direction(question, flip = false) {
  const unknown = items.find(item => item.finish === question.unknown.finish);
  return (question.known.cents < unknown.cents) !== flip ? 'higher' : 'lower';
}

async function answer(guest, game, flip = false) {
  return guest(`/session/${game.id}/answer`, { round: game.round.id, guess: direction(game.round, flip) });
}

test('higher and lower compare integer cents; equal prices never make a question', () => {
  assert.equal(correctGuess({ cents: 500 }, { cents: 501 }, 'higher'), true);
  assert.equal(correctGuess({ cents: 500 }, { cents: 499 }, 'lower'), true);
  assert.equal(correctGuess({ cents: 500 }, { cents: 499 }, 'higher'), false);
  const pool = [{ ...items[0] }, { ...items[1], cents: items[0].cents }, items[2]];
  const pair = firstPair(pool, () => 0.1);
  assert.deepEqual(pair, [0, 2]);
  const next = nextIndex(pool, pair, 2, () => 0.1);
  assert.notEqual(pool[pair[1]].cents, pool[next].cents);
});

test('questions are diverse and guessing direction has no strong aggregate bias', () => {
  const pool = Array.from({ length: 100 }, (_, index) => ({
    ...items[index % items.length], base: 'base-' + index, cents: (index + 1) * 10,
  }));
  let rises = 0;
  let count = 0;
  for (let seed = 1; seed <= 100; seed++) {
    const sequence = dailySequence(pool, seed * 524287);
    for (let round = 1; round < sequence.length; round++) {
      const current = pool[sequence[round]];
      const previous = pool[sequence[round - 1]];
      assert.notEqual(current.cents, previous.cents);
      assert.ok(!sequence.slice(Math.max(0, round - 15), round).includes(sequence[round]));
      rises += Number(current.cents > previous.cents);
      count++;
    }
  }
  assert.ok(rises / count > 0.45 && rises / count < 0.55, String(rises / count));
});

test('server hides the unknown price, scores once, transitions skins and persists a verified loss', async () => {
  const { guest } = await harness();
  const play = await guest();
  const initial = await play('/session', { mode: 'classic', score: 999 });
  assert.equal(initial.status, 201);
  assert.equal(initial.body.score, 0);
  assert.ok(!Object.hasOwn(initial.body.round.unknown, 'cents'));
  assert.ok(!Object.hasOwn(initial.body.round.unknown, 'id'));
  const [first, duplicate] = await Promise.all([answer(play, initial.body), answer(play, initial.body)]);
  assert.equal(first.body.score, 1);
  assert.equal(duplicate.body.score, 1);
  assert.equal(first.body.round.known.finish, initial.body.round.unknown.finish);
  assert.equal(first.body.round.known.cents, first.body.last.revealed);
  assert.equal(first.body.last.correct, true);
  assert.ok(!Object.hasOwn(first.body.round.unknown, 'cents'));
  const wrong = await answer(play, first.body, true);
  assert.equal(wrong.body.score, 1);
  assert.equal(wrong.body.reason, 'miss');
  assert.equal(wrong.body.last.correct, false);
  assert.equal(wrong.body.record, true);
  const published = await play(`/session/${wrong.body.id}/submit`, { name: 'Top Frag', score: 999 });
  assert.equal(published.status, 200);
  assert.equal(published.body.rank, 1);
  await play(`/session/${wrong.body.id}/submit`, { name: 'Edited' });
  const board = await play('/leaderboard?period=all');
  assert.equal(board.body.entries.length, 1);
  assert.equal(board.body.entries[0].score, 1);
  assert.equal(board.body.entries[0].name, 'Top Frag');
  assert.equal(board.body.mine.rank, 1);
  assert.equal((await play('/stats')).body.best.classic, 1);
});

test('cross-origin mutations, invalid guesses, round skipping and foreign ownership fail', async () => {
  const { guest, request } = await harness();
  const play = await guest();
  const stranger = await guest();
  const { body: game } = await play('/session', { mode: 'classic' });
  const path = `/session/${game.id}`;
  assert.equal((await stranger(path)).status, 404);
  assert.equal((await stranger(path + '/answer', { round: game.round.id, guess: 'higher' })).status, 404);
  assert.equal((await stranger(path + '/submit', { name: 'Guest' })).status, 404);
  assert.equal((await play(path + '/submit', { name: 'Guest' })).status, 409);
  assert.equal((await play(path + '/answer', { round: game.round.id, guess: 'equal' })).status, 400);
  assert.equal((await play(path + '/answer', { round: crypto.randomUUID(), guess: 'higher' })).status, 409);
  assert.equal((await request('/session', { mode: 'classic' }, { site: 'https://other.example' })).status, 403);
});

test('clock is authoritative and expired classic sessions cannot submit', async () => {
  const { guest, sqlite } = await harness();
  const play = await guest();
  const { body: game } = await play('/session', { mode: 'clock' });
  assert.equal(game.deadline - game.serverTime, 60_000);
  sqlite.prepare('UPDATE games SET expires = ? WHERE id = ?').run(Date.now() - 25, game.id);
  assert.equal((await play(`/session/${game.id}`)).body.reason, 'time');
  assert.equal((await answer(play, game)).status, 409);
  const classic = (await play('/session', { mode: 'classic' })).body;
  sqlite.prepare('UPDATE games SET expires = ? WHERE id = ?').run(Date.now() - 25, classic.id);
  assert.equal((await play(`/session/${classic.id}`)).body.reason, 'expired');
  assert.equal((await play(`/session/${classic.id}/submit`, { name: 'Guest' })).status, 409);
});

test('Daily Challenge freezes questions and prices, permits one ranked attempt per guest', async () => {
  const { guest, publish } = await harness();
  const play = await guest();
  const other = await guest();
  const { body: first } = await play('/session', { mode: 'daily' });
  const { body: repeated } = await play('/session', { mode: 'daily' });
  assert.equal(first.ranked, true);
  assert.equal(repeated.ranked, false);
  assert.equal((await publish(items.map(item => ({ ...item, cents: item.cents * 2 })), Date.now())).body.published, true);
  const { body: second } = await other('/session', { mode: 'daily' });
  assert.deepEqual(first.round.known, second.round.known);
  assert.deepEqual(first.round.unknown, second.round.unknown);
  const answerOne = await answer(play, first);
  const answerTwo = await answer(other, second);
  assert.deepEqual(answerOne.body.round.known, answerTwo.body.round.known);
  assert.deepEqual(answerOne.body.round.unknown, answerTwo.body.round.unknown);
  const newGame = await other('/session', { mode: 'classic' });
  assert.equal(newGame.body.round.known.cents % 660, 0);
});

test('retrying the same start request preserves a single ranked daily run', async () => {
  const { guest, sqlite } = await harness();
  const play = await guest();
  const body = { mode: 'daily', requestId: crypto.randomUUID() };
  const [first, retry] = await Promise.all([play('/session', body), play('/session', body)]);
  assert.equal(first.body.id, retry.body.id);
  assert.equal(first.body.ranked, true);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM games').get().count, 1);
  const practice = await play('/session', { ...body, requestId: crypto.randomUUID() });
  assert.equal(practice.body.ranked, false);
});

test('leaderboard picks one verified score per player and breaks ties by earliest finish', async () => {
  const { guest, sqlite } = await harness();
  const first = await guest();
  const second = await guest();
  for (const [play, name, ended] of [[first, 'One', Date.now() - 9000], [second, 'Two', Date.now() - 3000], [first, 'One', Date.now() - 1000]]) {
    const { body: game } = await play('/session', { mode: 'classic' });
    await answer(play, game, true);
    sqlite.prepare('UPDATE games SET ended = ? WHERE id = ?').run(ended, game.id);
    assert.equal((await play(`/session/${game.id}/submit`, { name })).status, 200);
  }
  const { body: board } = await second('/leaderboard?period=all');
  assert.deepEqual(board.entries.map(row => row.name), ['One', 'Two']);
  assert.equal(board.mine.rank, 2);
  const weekly = await second('/leaderboard?period=week');
  assert.equal(new Date(weekly.body.resets).getUTCDay(), 1);
});

test('invalid upstream uploads preserve the previous snapshot; stale prices allow practice', async () => {
  const { guest, request, publish, sqlite } = await harness();
  assert.equal((await request('/sync', { catalogue: [], sourceUpdated: Date.now() })).status, 401);
  assert.equal((await publish([items[0]])).status, 422);
  assert.equal((await request('/status')).body.count, items.length);
  sqlite.prepare('UPDATE snapshots SET source_updated = ?').run(Date.now() - 7 * HOUR);
  assert.equal((await request('/status')).body.stale, true);
  assert.equal((await request('/status')).body.ranked, true);
  sqlite.prepare('UPDATE snapshots SET source_updated = ?').run(Date.now() - DAY - 1000);
  const play = await guest();
  const { body: game } = await play('/session', { mode: 'classic' });
  assert.equal(game.ranked, false);
  await answer(play, game, true);
  assert.equal((await play(`/session/${game.id}/submit`, { name: 'Game Fan' })).status, 409);
});

test('pricing join rejects ambiguous variants, missing prices, currencies and stock', () => {
  const metadata = {
    id: 'test', skin_id: 'test-base', category: { name: 'Knives' }, market_hash_name: 'Doppler',
    weapon: { name: 'Knife' }, pattern: { name: 'Doppler' }, wear: { name: 'Factory New' },
    rarity: { name: 'Covert', color: '#fa3244' }, image: marketImage, phase: 'Ruby',
  };
  const ruby = { market_hash_name: 'Doppler', version: 'Ruby', currency: 'USD', min_price: 123.45, quantity: 3, updated_at: 10 };
  const joined = joinMarket([metadata], [ruby, { ...ruby, version: 'Sapphire', min_price: 360 }]);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].cents, 12345);
  assert.equal(joined[0].variant, 'Ruby');
  assert.equal(selectCatalogue(joined).length, 1);
  for (const bad of [
    { min_price: 0 }, { min_price: null }, { min_price: Infinity }, { currency: 'EUR' }, { quantity: 0 }, { version: null },
  ]) assert.equal(joinMarket([metadata], [{ ...ruby, ...bad }]).length, 0);
  assert.equal(joinMarket([metadata, { ...metadata, id: 'ambiguous' }], [ruby]).length, 0);
  assert.equal(joinMarket([metadata], [ruby, ruby]).length, 0);
});
