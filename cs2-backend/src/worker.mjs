import {
  DAY, HOUR, MODES, DAILY_ROUNDS, utcDay, poolFor, enabled, publicSkin,
  firstPair, nextIndex, dailySequence, correctGuess,
} from './engine.mjs';

const COOKIE = 'cs2_guest';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const caches = new Map();
const snapshotFields = 'id, created, source_updated, total, special';
const blocked = /(?:fuck|shit|n[i1][gq][gq]|[fk]a[gq][gq]|cunt|https?|www)/iu;

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function send(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function statement(env, sql, ...values) {
  return env.DB.prepare(sql).bind(...values);
}

async function readJson(request, limit = 4096) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) {
    throw new HttpError('Send a JSON request.', 415);
  }
  if (!request.body || Number(request.headers.get('Content-Length')) > limit) {
    throw new HttpError('Invalid request size.', 413);
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new HttpError('Request is too large.', 413);
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const data = JSON.parse(text + decoder.decode());
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch {
    throw new HttpError('Invalid JSON.');
  }
}

async function charge(env, subject, action, limit, time) {
  const row = await statement(env, `INSERT INTO quotas(subject, action, window, count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT(subject, action, window) DO UPDATE SET count = count + 1 WHERE count < ?
    RETURNING count`, subject, action, Math.floor(time / 60_000), limit).first();
  if (!row) throw new HttpError('Too many requests. Try again in a minute.', 429);
}

async function identify(env, request, time, create = true) {
  const id = request.headers.get('Cookie')?.match(/(?:^|;\s*)cs2_guest=([^;]+)/)?.[1];
  if (id && uuid.test(id)) {
    const player = await statement(env, 'SELECT * FROM players WHERE id = ?', id).first();
    if (player) return { player };
  }
  if (!create) return {};
  await charge(env, request.headers.get('CF-Connecting-IP') ?? 'local', 'new-player', 24, time);
  const player = { id: crypto.randomUUID(), name: null };
  await statement(env, 'INSERT INTO players (id, created) VALUES (?, ?)', player.id, time).run();
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return {
    player,
    cookie: `${COOKIE}=${player.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`,
  };
}

function latest(env) {
  return statement(env, `SELECT ${snapshotFields} FROM snapshots ORDER BY source_updated DESC, created DESC, id DESC LIMIT 1`).first();
}

async function catalogueFor(env, id) {
  if (caches.has(id)) return caches.get(id);
  const row = await statement(env, 'SELECT catalogue FROM snapshots WHERE id = ?', id).first();
  if (!row) throw new HttpError('The price snapshot is unavailable. Start a new game.', 503);
  const catalogue = JSON.parse(row.catalogue);
  if (caches.size >= 4) caches.delete(caches.keys().next().value);
  caches.set(id, catalogue);
  return catalogue;
}

function marketStatus(snapshot, time) {
  if (!snapshot) return { available: false };
  const age = time - snapshot.source_updated;
  return {
    available: true,
    count: snapshot.total,
    synced: snapshot.created,
    priced: snapshot.source_updated,
    stale: age >= 6 * HOUR,
    ranked: age < DAY,
    modes: { classic: true, clock: true, special: snapshot.special > 1, daily: true },
  };
}

async function best(env, player, mode) {
  const row = await statement(env, `SELECT MAX(score) AS score FROM games
    WHERE player = ? AND mode = ? AND ended IS NOT NULL
      AND json_extract(state, '$.reason') IN ('miss','time','complete')`, player, mode).first();
  return row?.score ?? 0;
}

async function frozenDaily(env, snapshot, day, pool) {
  const existing = await statement(env, 'SELECT * FROM daily WHERE day = ?', day).first();
  if (existing) return existing;
  const sequence = dailySequence(pool, crypto.getRandomValues(new Uint32Array(1))[0]);
  await statement(env, 'INSERT OR IGNORE INTO daily (day, snapshot, sequence) VALUES (?, ?, ?)',
    day, snapshot, JSON.stringify(sequence)).run();
  return statement(env, 'SELECT * FROM daily WHERE day = ?', day).first();
}

function roundView(pool, indices, id) {
  const [known, unknown] = indices.map(index => pool[index]);
  return {
    id,
    known: { ...publicSkin(known), cents: known.cents },
    unknown: publicSkin(unknown),
  };
}

function publicGame(game, pool, time, personalBest) {
  const state = JSON.parse(game.state);
  const view = {
    id: game.id, mode: game.mode, ranked: Boolean(game.ranked), score: game.score,
    number: game.score + 1, ended: game.ended !== null, reason: state.reason ?? null,
    deadline: game.mode === 'clock' ? game.expires : null, serverTime: time,
    personalBest, record: game.ended !== null && game.score > state.openingBest,
    submitted: game.submitted !== null,
  };
  const last = state.last;
  if (last) {
    view.last = {
      ...roundView(pool, last.indices, last.id), guess: last.guess,
      correct: last.correct, revealed: pool[last.indices[1]].cents,
    };
  }
  if (!view.ended) view.round = roundView(pool, state.indices, state.round);
  return view;
}

async function start(env, player, request, time) {
  const { mode, practice = false, requestId = null } = await readJson(request);
  if (!MODES.includes(mode) || typeof practice !== 'boolean') throw new HttpError('Choose a valid game mode.');
  if (requestId !== null && (typeof requestId !== 'string' || !uuid.test(requestId))) {
    throw new HttpError('Invalid start request.');
  }
  const replay = async () => {
    if (!requestId) return null;
    const saved = await statement(env, 'SELECT * FROM games WHERE player = ? AND start_key = ?', player.id, requestId).first();
    if (!saved) return null;
    if (saved.mode !== mode) throw new HttpError('This start request belongs to another mode.', 409);
    const resumed = await expire(env, saved, time);
    const pool = poolFor(await catalogueFor(env, saved.snapshot), mode);
    return publicGame(resumed, pool, time, Math.max(await best(env, player.id, mode), resumed.score));
  };
  const existing = await replay();
  if (existing) return existing;
  const snapshot = await latest(env);
  if (!snapshot) throw new HttpError('The first price update is pending. Try again shortly.', 503);
  let pool = poolFor(await catalogueFor(env, snapshot.id), mode);
  if (!enabled(pool)) throw new HttpError('This mode needs more valid skin prices.', 503);
  let snapshotId = snapshot.id;
  let ranked = !practice && marketStatus(snapshot, time).ranked;
  const day = mode === 'daily' ? utcDay(time) : null;
  let sequence = null;
  if (day) {
    const frozen = await frozenDaily(env, snapshotId, day, pool);
    snapshotId = frozen.snapshot;
    pool = await catalogueFor(env, snapshotId);
    sequence = JSON.parse(frozen.sequence);
    if (snapshotId !== snapshot.id) {
      const saved = await statement(env, `SELECT ${snapshotFields} FROM snapshots WHERE id = ?`, snapshotId).first();
      ranked &&= marketStatus(saved, time).ranked;
    }
  }
  const openingBest = await best(env, player.id, mode);
  const indices = sequence ? sequence.slice(0, 2) : firstPair(pool);
  const state = JSON.stringify({ indices, recent: indices, round: crypto.randomUUID(), openingBest });
  const id = crypto.randomUUID();
  const expires = mode === 'clock' ? time + 60_000 : day ? Math.min(time + 2 * HOUR, Date.parse(day) + DAY) : time + 2 * HOUR;
  const insert = rank => statement(env, `INSERT OR IGNORE INTO games
    (id, player, snapshot, start_key, mode, day, ranked, started, expires, state)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  id, player.id, snapshotId, requestId, mode, day, Number(rank), time, expires, state).first();
  let game = await insert(ranked);
  if (!game && day && ranked) game = await insert(false);
  if (!game) {
    const recovered = await replay();
    if (recovered) return recovered;
    throw new HttpError('Could not start a game. Try again.', 503);
  }
  return publicGame(game, pool, time, openingBest);
}

async function ownedGame(env, id, player) {
  const game = await statement(env, 'SELECT * FROM games WHERE id = ? AND player = ?', id, player.id).first();
  if (!game) throw new HttpError('Game session not found.', 404);
  return game;
}

async function expire(env, game, time) {
  if (game.ended !== null || time < game.expires) return game;
  const state = JSON.parse(game.state);
  state.reason = game.mode === 'clock' ? 'time' : 'expired';
  return await statement(env, `UPDATE games
    SET ended = expires, state = ?, version = version + 1
    WHERE id = ? AND version = ? AND ended IS NULL RETURNING *`,
  JSON.stringify(state), game.id, game.version).first() ?? ownedGame(env, game.id, { id: game.player });
}

async function answer(env, request, game, pool, time) {
  const { round, guess } = await readJson(request);
  if (!uuid.test(round) || !['higher', 'lower'].includes(guess)) throw new HttpError('Choose Higher or Lower for the active round.');
  const state = JSON.parse(game.state);
  if (state.last?.id === round && state.last.guess === guess) return game;
  if (game.ended !== null || state.round !== round) throw new HttpError('This round has already closed. Reload the game state.', 409);
  const [known, unknown] = state.indices.map(index => pool[index]);
  const correct = correctGuess(known, unknown, guess);
  const score = game.score + Number(correct);
  state.last = { id: state.round, indices: state.indices, guess, correct };
  if (!correct) {
    state.reason = 'miss';
  } else if (game.mode === 'daily' && score === DAILY_ROUNDS) {
    state.reason = 'complete';
  } else {
    let next;
    if (game.mode === 'daily') {
      const daily = await statement(env, 'SELECT sequence FROM daily WHERE day = ?', game.day).first();
      next = JSON.parse(daily.sequence)[score + 1];
    } else {
      next = nextIndex(pool, state.recent, score + 1);
    }
    state.indices = [state.indices[1], next];
    state.recent = [...state.recent.slice(-15), next];
    state.round = crypto.randomUUID();
  }
  const updated = await statement(env, `UPDATE games SET score = ?, ended = ?, state = ?, version = version + 1
    WHERE id = ? AND version = ? AND ended IS NULL AND expires > ? RETURNING *`,
  score, state.reason ? time : null, JSON.stringify(state), game.id, game.version, time).first();
  if (updated) return updated;
  const current = await ownedGame(env, game.id, { id: game.player });
  const last = JSON.parse(current.state).last;
  if (last?.id === round && last.guess === guess) return current;
  throw new HttpError('This round has already closed. Reload the game state.', 409);
}

function rankWindow(period, time) {
  const day = Date.parse(utcDay(time));
  if (period === 'day') return [day, day + DAY];
  if (period === 'week') {
    const monday = day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;
    return [monday, monday + 7 * DAY];
  }
  if (period === 'month') {
    const date = new Date(day);
    return [Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1),
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)];
  }
  return [0, null];
}

async function leaderboard(env, player, mode, period, page, time) {
  const [since, resets] = rankWindow(period, time);
  const result = await statement(env, `WITH attempts AS (
    SELECT games.id, player, players.name AS name, score, ended,
      ROW_NUMBER() OVER (PARTITION BY player ORDER BY score DESC, ended, games.id) AS attempt
    FROM games JOIN players ON players.id = games.player
    WHERE mode = ? AND ended >= ? AND submitted IS NOT NULL
      AND players.moderated = 0 AND players.name IS NOT NULL
  ), ranks AS (
    SELECT player, name, score, ended, ROW_NUMBER() OVER (ORDER BY score DESC, ended, id) AS rank
    FROM attempts WHERE attempt = 1
  ) SELECT rank, name, score, ended, player = ? AS mine FROM ranks
    WHERE rank BETWEEN ? AND ? OR player = ? ORDER BY rank`,
  mode, since, player ?? '', page * 20 + 1, page * 20 + 21, player ?? '').all();
  const rows = result.results ?? [];
  return {
    entries: rows.filter(row => row.rank > page * 20 && row.rank <= page * 20 + 20),
    mine: rows.find(row => row.mine) ?? null,
    hasMore: page < 4 && rows.some(row => row.rank === page * 20 + 21),
    resets,
  };
}

async function submit(env, game, player, request, time) {
  if (!game.ranked || !['miss', 'time', 'complete'].includes(JSON.parse(game.state).reason)) {
    throw new HttpError('Only completed ranked runs can be published.', 409);
  }
  if (player.moderated) throw new HttpError('Score publication is unavailable for this profile.', 403);
  if (game.submitted === null) {
    const body = await readJson(request);
    const name = typeof body.name === 'string' ? body.name.normalize('NFKC').trim().replace(/ +/g, ' ') : '';
    if (!/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,19}$/u.test(name) || blocked.test(name)) {
      throw new HttpError('Use a display name with 2–20 letters, numbers, spaces, underscores or hyphens.');
    }
    // Both updates share one D1 transaction. The second update cannot rename an already published run.
    await env.DB.batch([
      statement(env, `UPDATE players SET name = ? WHERE id = ? AND moderated = 0 AND EXISTS
        (SELECT 1 FROM games WHERE id = ? AND player = ? AND submitted IS NULL)`,
      name, player.id, game.id, player.id),
      statement(env, `UPDATE games SET submitted = ? WHERE id = ? AND player = ? AND submitted IS NULL
        AND EXISTS (SELECT 1 FROM players WHERE id = ? AND moderated = 0)`,
      time, game.id, player.id, player.id),
    ]);
    game = await ownedGame(env, game.id, player);
    if (game.submitted === null) throw new HttpError('Score publication is unavailable for this profile.', 403);
  }
  return { submitted: true, rank: (await leaderboard(env, player.id, game.mode,
    game.mode === 'daily' ? 'day' : 'all', 0, time)).mine?.rank ?? null };
}

async function authorizedSync(request, token) {
  const header = request.headers.get('Authorization') ?? '';
  if (!token || header.length > 1024) return false;
  const digest = async text => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [expected, supplied] = await Promise.all([digest(`Bearer ${token}`), digest(header)]);
  let diff = 0;
  for (let index = 0; index < expected.length; index++) diff |= expected[index] ^ supplied[index];
  return diff === 0;
}

function validItem(item) {
  return item && ['id', 'base', 'name', 'weapon', 'finish', 'wear', 'rarity', 'category']
    .every(field => typeof item[field] === 'string' && item[field].length > 0 && item[field].length <= 180) &&
    typeof item.image === 'string' && item.image.length <= 500 &&
    /^https:\/\/[a-z0-9.-]+\.steamstatic\.com\/economy\/image\/[A-Za-z0-9_-]+\/512fx384f$/.test(item.image) &&
    typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color) && Number.isSafeInteger(item.cents) && item.cents > 0 &&
    Number.isSafeInteger(item.quantity) && item.quantity > 0 &&
    (item.variant === null || /^(?:Phase [1-4]|Black Pearl|Ruby|Sapphire|Emerald)$/.test(item.variant)) &&
    typeof item.stattrak === 'boolean' && typeof item.souvenir === 'boolean';
}

async function sync(env, request, time) {
  if (!await authorizedSync(request, env.SYNC_TOKEN)) throw new HttpError('Unauthorized.', 401);
  const { sourceUpdated, catalogue } = await readJson(request, 550_000);
  if (!Number.isSafeInteger(sourceUpdated) || sourceUpdated < time - DAY || sourceUpdated > time + 300_000 ||
      !Array.isArray(catalogue) || catalogue.length < Number(env.MIN_SKINS ?? 200) || catalogue.length > 600 ||
      !catalogue.every(validItem) || new Set(catalogue.map(item => item.id)).size !== catalogue.length || !enabled(catalogue)) {
    throw new HttpError('Snapshot failed validation.', 422);
  }
  const previous = await latest(env);
  if (previous && catalogue.length < previous.total * 0.8) throw new HttpError('Snapshot completeness regressed.', 422);
  const special = poolFor(catalogue, 'special');
  const snapshot = await statement(env, `INSERT INTO snapshots (id, created, source_updated, total, special, catalogue)
    SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM snapshots WHERE source_updated >= ?)
    RETURNING id`, crypto.randomUUID(), time, sourceUpdated, catalogue.length,
  enabled(special) ? special.length : 0, JSON.stringify(catalogue), sourceUpdated).first();
  if (snapshot) {
    await env.DB.batch([
      statement(env, `DELETE FROM games WHERE expires < ? AND (ended IS NULL OR
        json_extract(state, '$.reason') IN ('expired','abandoned'))`, time - DAY),
      statement(env, 'DELETE FROM quotas WHERE window < ?', Math.floor(time / 60_000) - 90),
      statement(env, `UPDATE games SET snapshot = NULL, state = json_object('reason', json_extract(state, '$.reason'))
        WHERE expires < ? AND snapshot IS NOT NULL`, time - 7 * DAY),
      statement(env, 'DELETE FROM daily WHERE day < ?', utcDay(time - 7 * DAY)),
      statement(env, `DELETE FROM snapshots WHERE created < ?
        AND id NOT IN (SELECT snapshot FROM games WHERE snapshot IS NOT NULL)
        AND id NOT IN (SELECT snapshot FROM daily)`, time - 7 * DAY),
    ]);
  }
  return send({ published: Boolean(snapshot) });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const time = Date.now();
  const method = request.method;
  const path = url.pathname;
  if (path === '/sync' && method === 'POST') return sync(env, request, time);
  if (path === '/status' && method === 'GET') return send(marketStatus(await latest(env), time));
  if (path === '/leaderboard' && method === 'GET') {
    const mode = url.searchParams.get('mode') ?? 'classic';
    const period = url.searchParams.get('period') ?? 'day';
    const page = Number(url.searchParams.get('page') ?? '0');
    if (!MODES.includes(mode) || !['day','week','month','all'].includes(period) ||
        !Number.isInteger(page) || page < 0 || page > 4) throw new HttpError('Invalid leaderboard filter.');
    const { player } = await identify(env, request, time, false);
    return send(await leaderboard(env, player?.id, mode, period, page, time));
  }
  if (path === '/stats' && method === 'GET') {
    const { player, cookie } = await identify(env, request, time);
    const rows = await statement(env, `SELECT mode, MAX(score) AS score FROM games WHERE player = ?
      AND ended IS NOT NULL AND json_extract(state, '$.reason') IN ('miss','time','complete') GROUP BY mode`, player.id).all();
    return send({ name: player.name, best: Object.fromEntries(rows.results.map(row => [row.mode, row.score])) },
      200, cookie ? { 'Set-Cookie': cookie } : {});
  }
  if (path === '/session' && method === 'POST') {
    const { player, cookie } = await identify(env, request, time);
    await charge(env, player.id, 'start', 12, time);
    return send(await start(env, player, request, time), 201, cookie ? { 'Set-Cookie': cookie } : {});
  }
  const route = /^\/session\/([^/]+)(?:\/(answer|abandon|submit))?$/.exec(path);
  if (!route || !uuid.test(route[1]) || method !== (route[2] ? 'POST' : 'GET')) throw new HttpError('Page not found.', 404);
  const { player } = await identify(env, request, time, false);
  if (!player) throw new HttpError('Game session not found.', 404);
  if (route[2]) await charge(env, player.id, route[2], route[2] === 'answer' ? 90 : 12, time);
  let game = await expire(env, await ownedGame(env, route[1], player), time);
  if (route[2] === 'submit') return send(await submit(env, game, player, request, time));
  if (route[2] === 'abandon' && game.ended === null) {
    const state = JSON.parse(game.state);
    state.reason = 'abandoned';
    game = await statement(env, `UPDATE games SET ended = ?, state = ?, version = version + 1
      WHERE id = ? AND ended IS NULL RETURNING *`, time, JSON.stringify(state), game.id).first()
      ?? await ownedGame(env, game.id, player);
  }
  if (!game.snapshot) throw new HttpError('This saved game has expired. Start a new run.', 410);
  const pool = poolFor(await catalogueFor(env, game.snapshot), game.mode);
  if (route[2] === 'answer') game = await answer(env, request, game, pool, time);
  const personalBest = await best(env, player.id, game.mode);
  return send(publicGame(game, pool, time, Math.max(personalBest, game.score)));
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const syncRoute = new URL(request.url).pathname === '/sync';
    if (origin && origin !== env.SITE_ORIGIN) return send({ error: 'This origin is unavailable.' }, 403);
    if (request.method === 'POST' && !syncRoute && origin !== env.SITE_ORIGIN) {
      return send({ error: 'Origin required.' }, 403);
    }
    const cors = origin ? {
      'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    } : {};
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    let response;
    try {
      response = await handle(request, env);
    } catch (error) {
      if (!(error instanceof HttpError)) console.error('CS2 request failed', error);
      response = send({ error: error instanceof HttpError ? error.message : 'The game service is temporarily unavailable.' },
        error instanceof HttpError ? error.status : 503);
    }
    for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  },
};
