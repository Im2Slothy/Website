export const MODES = ['classic', 'clock', 'special', 'daily'];
export const HOUR = 3_600_000;
export const DAY = HOUR * 24;
export const DAILY_ROUNDS = 30;

export function utcDay(time) {
  return new Date(time).toISOString().slice(0, 10);
}

export function poolFor(catalogue, mode) {
  return mode === 'special'
    ? catalogue.filter(item => ['Knives', 'Gloves'].includes(item.category))
    : catalogue;
}

export function publicSkin(item) {
  const { weapon, finish, wear, rarity, color, image, variant, stattrak, souvenir } = item;
  return { weapon, finish, wear, rarity, color, image, variant, stattrak, souvenir };
}

export function enabled(pool) {
  return pool.length > 1 && pool.some(item => item.cents !== pool[0].cents);
}

function targetDifference(round) {
  if (round <= 5) return [0.48, 2.25];
  if (round <= 15) return [0.19, 1.3];
  return [0.035, 0.61];
}

function pick(pool, known, round, recent, random) {
  const recentBases = new Set(recent.map(index => pool[index].base));
  const recentWeapons = recent.slice(-4).map(index => pool[index].weapon);
  const valid = pool.map((item, index) => ({ item, index }))
    .filter(({ item }) => item.cents !== known.cents);
  const fresh = valid.filter(({ item }) => !recentBases.has(item.base));
  const distinct = valid.filter(({ item }) => item.base !== known.base);
  const preferred = random() < 0.5 ? 1 : -1;
  const candidates = fresh.length ? fresh : distinct.length ? distinct : valid;
  const direction = candidates.filter(({ item }) => Math.sign(item.cents - known.cents) === preferred);
  const choices = direction.length ? direction : candidates;
  const [min, max] = targetDifference(round);
  let totalWeight = 0;
  let selected;
  for (const choice of choices) {
    const { item } = choice;
    const difference = Math.abs(Math.log(item.cents / known.cents));
    const distance = Math.max(min - difference, difference - max, 0);
    const variety = recentWeapons.includes(item.weapon) ? 0.38 : 1;
    const familiarity = round <= 5 && ['AK-47', 'AWP', 'M4A1-S', 'USP-S', 'Glock-18'].includes(item.weapon) ? 1.5 : 1;
    const weight = variety * familiarity * Math.exp(-distance * 4) + 0.00001;
    totalWeight += weight;
    if (random() * totalWeight < weight) selected = choice.index;
  }
  return selected;
}

export function firstPair(pool, random = Math.random) {
  const known = Math.floor(random() * pool.length);
  return [known, pick(pool, pool[known], 1, [known], random)];
}

export function nextIndex(pool, recent, round, random = Math.random) {
  return pick(pool, pool[recent.at(-1)], round, recent, random);
}

export function dailySequence(pool, seed) {
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const sequence = firstPair(pool, random);
  while (sequence.length <= DAILY_ROUNDS) {
    sequence.push(nextIndex(pool, sequence.slice(-16), sequence.length, random));
  }
  return sequence;
}

export function correctGuess(known, unknown, guess) {
  return guess === (unknown.cents > known.cents ? 'higher' : 'lower');
}
