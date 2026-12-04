import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

export const METADATA = 'https://raw.githubusercontent.com/ByMykel/CSGO-API/main/public/api/en/skins_not_grouped.json';
const SKINPORT = 'https://api.skinport.com/v1/items?app_id=730&currency=USD';
const CATEGORIES = new Set(['Rifles', 'Pistols', 'SMGs', 'Heavy', 'Knives', 'Gloves']);
const SNIPERS = new Set(['AWP', 'SSG 08', 'G3SG1', 'SCAR-20']);
const SHOTGUNS = new Set(['Nova', 'XM1014', 'MAG-7', 'Sawed-Off']);

function key(name, variant) {
  return JSON.stringify([name, variant ?? null]);
}

function uniqueBy(rows, getKey) {
  const result = new Map();
  const ambiguous = new Set();
  for (const row of rows) {
    const id = getKey(row);
    if (result.has(id)) ambiguous.add(id);
    result.set(id, row);
  }
  for (const id of ambiguous) result.delete(id);
  return result;
}

function hasValidMetadata(item) {
  return item && CATEGORIES.has(item.category?.name) && item.id && item.skin_id &&
    item.market_hash_name && item.weapon?.name && item.pattern?.name && item.wear?.name &&
    item.rarity?.name && /^#[0-9a-f]{6}$/i.test(item.rarity.color) &&
    /^https:\/\/[a-z0-9.-]+\.steamstatic\.com\/economy\/image\/[A-Za-z0-9_-]+$/.test(item.image);
}

export function joinMarket(metadata, prices) {
  if (!Array.isArray(metadata) || !Array.isArray(prices)) throw new Error('Expected two provider arrays');
  const byName = uniqueBy(metadata.filter(hasValidMetadata), item => key(item.market_hash_name, item.phase));
  const listings = uniqueBy(prices.filter(item => item && typeof item.market_hash_name === 'string' &&
    (item.version === null || typeof item.version === 'string')), item => key(item.market_hash_name, item.version));
  const joined = [];
  for (const [listingKey, listing] of listings) {
    const item = byName.get(listingKey);
    if (!item || listing.currency !== 'USD' || !Number.isFinite(listing.min_price) ||
        !Number.isInteger(listing.quantity) || listing.quantity < 1 ||
        !Number.isInteger(listing.updated_at) || listing.updated_at < 1) continue;
    const cents = Math.round(listing.min_price * 100);
    if (!Number.isSafeInteger(cents) || cents < 1) continue;
    const weapon = item.weapon.name;
    const category = SNIPERS.has(weapon) ? 'Snipers' : SHOTGUNS.has(weapon) ? 'Shotguns' : item.category.name;
    joined.push({
      id: item.id, base: JSON.stringify([weapon, item.pattern.name]), name: item.market_hash_name,
      weapon, finish: item.pattern.name, wear: item.wear.name, rarity: item.rarity.name,
      color: item.rarity.color, image: item.image + '/512fx384f', variant: item.phase ?? null,
      stattrak: item.stattrak === true, souvenir: item.souvenir === true, category,
      cents, quantity: listing.quantity, updated: listing.updated_at * 1000,
    });
  }
  return joined;
}

function priority(item) {
  return createHash('sha256').update(item.id).digest().readUInt32BE();
}

export function selectCatalogue(joined, limit = 480) {
  const buckets = new Map();
  const byBase = new Map();
  const sorted = joined.map(item => ({ item, priority: priority(item) }))
    .sort((a, b) => a.priority - b.priority);
  for (const { item } of sorted) {
    // Cap repeated finishes while sharing space between categories and price ranges.
    const appearances = byBase.get(item.base) ?? 0;
    if (appearances >= 3) continue;
    byBase.set(item.base, appearances + 1);
    const tier = Math.floor(Math.log10(item.cents));
    const bucket = key(item.category, tier);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push(item);
  }
  const result = [];
  for (let row = 0; result.length < limit; row++) {
    const next = [...buckets.values()].flatMap(bucket => bucket[row] ? [bucket[row]] : []);
    if (!next.length) break;
    for (const { updated, ...item } of next.slice(0, limit - result.length)) result.push(item);
  }
  return result;
}

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) {
    const error = new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
    error.rateLimited = response.status === 429;
    error.retryAfter = Number(response.headers.get('Retry-After')) || 0;
    throw error;
  }
  return response;
}

async function retry(run, attempts = 3) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await run();
    } catch (error) {
      console.error(error.message);
      if (attempt === attempts - 1) throw error;
      const delay = Math.max(error.rateLimited ? 330_000 : 5000 * 2 ** attempt, (error.retryAfter ?? 0) * 1000);
      await wait(delay + Math.floor(Math.random() * 1_000));
    }
  }
}

async function synchronize() {
  const endpoint = process.env.CS2_API_URL;
  const token = process.env.SYNC_TOKEN;
  if (!endpoint || !token) throw new Error('Set CS2_API_URL and SYNC_TOKEN');
  const metadata = process.env.METADATA_FILE
    ? JSON.parse(await readFile(process.env.METADATA_FILE, 'utf8'))
    : await retry(async () => (await request(METADATA)).json());
  const prices = await retry(async () => (await request(SKINPORT, {
    headers: { 'Accept-Encoding': 'br' },
  })).json());
  if (!Array.isArray(prices) || !Array.isArray(metadata) || prices.length < 10_000 || metadata.length < 10_000) {
    throw new Error('Upstream dataset failed completeness checks');
  }
  const joined = joinMarket(metadata, prices);
  if (joined.length < 2_000) throw new Error(`Only ${joined.length} usable matches`);
  const catalogue = selectCatalogue(joined);
  const selectedIds = new Set(catalogue.map(item => item.id));
  // Most or all rows share one bulk-cache timestamp. Use the oldest selected quote.
  const sourceUpdated = Math.min(...joined.filter(item => selectedIds.has(item.id)).map(item => item.updated));
  const body = JSON.stringify({ sourceUpdated, catalogue });
  await retry(() => request(new URL('/sync', endpoint).href, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body,
  }));
  console.log(`Published ${catalogue.length} of ${joined.length} matched skins from ${new Date(sourceUpdated).toISOString()}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await synchronize().catch(error => { console.error(error.message); process.exitCode = 1; });
}
