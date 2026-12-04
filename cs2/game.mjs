const modes = {
  classic: 'Classic', clock: 'Beat the Clock', special: 'Knives & Gloves', daily: 'Daily Challenge',
};
const canonical = 'https://im2slothy.com/cs2/';
const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const endpoint = local ? `${location.protocol}//${location.hostname}:8787` : 'https://cs2-api.im2slothy.com';
const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const dateTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const params = new URLSearchParams(location.search);

function make(tag, name, value) {
  const node = document.createElement(tag);
  if (name) node.className = name;
  if (value !== undefined) node.textContent = value;
  return node;
}

function modeFromURL() {
  const mode = params.get('mode');
  return Object.hasOwn(modes, mode) ? mode : 'classic';
}

function notice(id, text = '') {
  const node = $(id);
  node.textContent = text;
  node.hidden = !text;
}

async function api(path, payload) {
  const options = { credentials: 'include', signal: AbortSignal.timeout(12_000) };
  if (payload !== undefined) {
    options.method = 'POST';
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(payload);
  }
  let result;
  try {
    const response = await fetch(endpoint + path, options);
    result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
  } catch (error) {
    if (error.status) throw error;
    throw new Error('Could not reach the game service. Try again in a moment.');
  }
  return result;
}

function statusNotice(status) {
  if (!status.available) return 'The first market update is pending.';
  if (!status.ranked) return 'Prices are over 24 hours old. Practice is available while ranked play is paused.';
  if (status.stale) return 'The last market prices are over six hours old.';
  return '';
}

function storageGet(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}

function storageSet(key, value) {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch { /* The current page can still play without refresh recovery. */ }
}

async function home() {
  api('/stats').then(profile => { $('home-best').textContent = profile.best.classic ?? 0; }).catch(() => {});
  try {
    const status = await api('/status');
    $('skin-count').textContent = status.count ?? '–';
    $('market-updated').textContent = status.synced ? dateTime.format(status.synced) + ' UTC' : 'Pending';
    notice('market-notice', statusNotice(status));
  } catch (error) {
    $('market-updated').textContent = 'Unavailable';
    notice('market-notice', error.message);
  }
}

function price(cents) { return money.format(cents / 100); }
function skinName(item) { return `${item.weapon} | ${item.finish}${item.variant ? ' · ' + item.variant : ''}`; }

function skinPanel(item, known, submitGuess) {
  const skin = make('section', 'skin');
  skin.setAttribute('aria-label', known ? 'Known skin' : 'Skin to guess');
  if (/^#[0-9a-f]{6}$/i.test(item.color)) skin.style.setProperty('--rarity', item.color);
  const visual = make('div', 'skin-visual');
  const img = make('img', 'loading');
  img.width = 512;
  img.height = 384;
  img.alt = skinName(item);
  img.addEventListener('load', () => img.classList.remove('loading'), { once: true });
  img.addEventListener('error', () => visual.replaceChildren(make('span', 'skin-placeholder', 'Skin image unavailable')), { once: true });
  img.src = item.image;
  visual.append(img);

  const info = make('div', 'skin-info');
  const details = [item.wear, item.rarity, item.variant, item.stattrak && 'StatTrak™', item.souvenir && 'Souvenir']
    .filter(Boolean).join(' · ');
  info.append(make('p', 'skin-weapon', item.weapon), make('h2', '', item.finish), make('p', 'skin-detail', details));
  if (known) {
    info.append(make('div', 'skin-price', price(item.cents)));
  } else {
    const controls = make('div', 'actions guess-buttons');
    for (const [guess, label, style, keys] of [
      ['higher', 'Higher ↑', 'primary', 'ArrowUp W'],
      ['lower', 'Lower ↓', 'secondary', 'ArrowDown S'],
    ]) {
      const button = make('button', 'button ' + style, label);
      button.type = 'button';
      button.setAttribute('aria-keyshortcuts', keys);
      button.addEventListener('click', () => submitGuess(guess));
      controls.append(button);
    }
    info.append(controls);
  }
  skin.append(visual, info);
  return skin;
}

function delay(ms) {
  return reduced.matches ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms));
}

async function animatePrice(node, cents) {
  if (reduced.matches) {
    node.textContent = price(cents);
    return;
  }
  const started = performance.now();
  await new Promise(resolve => {
    const frame = time => {
      const progress = Math.min(1, (time - started) / 480);
      node.textContent = price(Math.round(cents * (1 - (1 - progress) ** 3)));
      if (progress < 1 && !document.hidden) requestAnimationFrame(frame);
      else { node.textContent = price(cents); resolve(); }
    };
    // The timeout also completes the reveal if the tab is put in the background.
    const finish = setTimeout(() => { node.textContent = price(cents); resolve(); }, 650);
    requestAnimationFrame(function next(time) {
      if (time - started >= 480 || document.hidden) clearTimeout(finish);
      frame(time);
    });
  });
}

async function play() {
  const mode = modeFromURL();
  const key = 'cs2-session-' + mode;
  const board = $('comparison');
  const dialog = $('menu-dialog');
  $('menu-clock').hidden = mode !== 'clock';
  let locked = false;
  let game;
  let retrier;
  let clock;
  let name = '';
  let clockReference = 0;
  let firstFocus = false;
  let startKey = storageGet(key + '-pending');

  function displayMarket(status) {
    const source = status.priced ? `Skinport USD listings · ${dateTime.format(status.priced)} UTC` : '';
    $('play-market').textContent = [source, statusNotice(status)].filter(Boolean).join(' · ');
  }
  api('/status').then(displayMarket).catch(() => {});
  const profile = api('/stats').then(data => {
    name = data.name ?? '';
    if (!$('display-name').value) $('display-name').value = name;
  }).catch(() => {});

  function busy(value) {
    locked = value;
    for (const button of board.querySelectorAll('button')) button.disabled = value;
    $('pause').disabled = value;
  }

  function problem(error, action) {
    notice('play-message', error.message);
    retrier = action;
    $('retry-game').hidden = false;
  }

  function clearProblem() {
    notice('play-message');
    retrier = undefined;
    $('retry-game').hidden = true;
  }

  function showRound(arrive) {
    const { round } = game;
    $('results').hidden = true;
    $('play-status').hidden = false;
    board.hidden = false;
    $('mode-name').textContent = modes[mode];
    $('ranked-label').textContent = game.ranked ? 'Ranked' : 'Practice';
    $('streak').textContent = game.score;
    $('play-best').textContent = game.personalBest;
    $('timer').hidden = !game.deadline;
    board.className = arrive ? 'comparison arrive' : 'comparison';
    const vs = make('span', 'vs', 'VS');
    vs.setAttribute('aria-hidden', 'true');
    board.replaceChildren(skinPanel(round.known, true), skinPanel(round.unknown, false, guess), vs);
  }

  function showResults() {
    if (dialog.open) dialog.close('continue');
    $('play-status').hidden = true;
    board.hidden = true;
    $('results').hidden = false;
    $('result-mode').textContent = `${modes[mode]} · ${game.ranked ? 'Ranked' : 'Practice'}`;
    $('results-title').textContent = ({
      complete: 'Challenge complete', time: 'Time’s up', expired: 'Run expired', abandoned: 'Run ended',
    })[game.reason] ?? 'Game over';
    $('result-message').textContent = game.score >= 21 ? 'Market mastermind.' :
      game.score >= 11 ? 'Certified skin collector.' : game.score >= 6 ? 'You know your skins.' :
        game.score >= 3 ? 'Good run.' : 'Back to the inventory.';
    $('final-score').textContent = game.score;
    $('final-best').textContent = game.personalBest;
    $('best-label').textContent = game.record && ['miss', 'complete', 'time'].includes(game.reason) ? 'NEW PERSONAL BEST' : 'PERSONAL BEST';
    const last = game.last;
    notice('last-result', last ? `${last.correct ? 'Correct' : 'Incorrect'} · ${skinName(last.known)} was ${price(last.known.cents)}. ${skinName(last.unknown)} was ${price(last.revealed)}.` : '');
    $('view-board').href = `../leaderboards/?mode=${mode}`;
    const publishable = game.ranked && ['miss', 'complete', 'time'].includes(game.reason);
    $('submit-score').hidden = !publishable || game.submitted;
    if (!$('display-name').value) $('display-name').value = name;
    notice('result-status', game.submitted ? 'Score published.' : '');
    $('results-title').focus({ preventScroll: true });
  }

  function install(next, arrive = false) {
    clearInterval(clock);
    game = next;
    clockReference = performance.now();
    storageSet(key, game.id);
    if (game.ended) {
      showResults();
    } else {
      showRound(arrive);
      if (game.deadline) {
        updateClock();
        clock = setInterval(updateClock, 200);
      }
    }
  }

  async function resume(id) {
    if (!id || locked) return;
    let expired = false;
    busy(true);
    try {
      install(await api(`/session/${id}`));
      clearProblem();
    } catch (error) {
      expired = error.status === 404 || error.status === 410;
      if (expired) storageSet(key, null);
      else problem(error, () => resume(id));
    } finally {
      busy(false);
    }
    if (expired) await start();
  }

  function updateClock() {
    const seconds = Math.max(0, Math.ceil((game.deadline - game.serverTime - (performance.now() - clockReference)) / 1_000));
    $('time-left').textContent = seconds;
    if (seconds === 0 && !locked) {
      clearInterval(clock);
      resume(game.id);
    }
  }

  async function start() {
    if (locked) return;
    clearProblem();
    busy(true);
    notice('play-message', 'Starting game…');
    $('replay').disabled = true;
    try {
      startKey ??= crypto.randomUUID();
      storageSet(key + '-pending', startKey);
      const next = await api('/session', { mode, practice: params.get('practice') === '1', requestId: startKey });
      startKey = null;
      storageSet(key + '-pending', null);
      if (params.has('new')) {
        params.delete('new');
        history.replaceState(null, '', location.pathname + (params.size ? '?' + params : ''));
      }
      install(next);
      clearProblem();
      firstFocus = true;
    } catch (error) {
      problem(error, start);
    } finally {
      busy(false);
      $('replay').disabled = false;
      if (firstFocus) {
        board.querySelector('button')?.focus({ preventScroll: true });
        firstFocus = false;
      }
    }
  }

  async function guess(direction) {
    if (locked || dialog.open || !game?.round) return;
    const id = game.id;
    const round = game.round.id;
    const keyboard = board.contains(document.activeElement);
    busy(true);
    clearProblem();
    try {
      const next = await api(`/session/${id}/answer`, { round, guess: direction });
      if (next.last?.id === round) {
        if (next.round) {
          const preload = new Image();
          preload.src = next.round.unknown.image;
        }
        const verdict = next.last.correct ? 'Correct' : 'Incorrect';
        board.classList.add(verdict.toLowerCase());
        const badge = board.querySelector('.vs');
        badge.textContent = next.last.correct ? '✓' : '×';
        $('round-announcement').textContent = `${verdict}. ${skinName(next.last.unknown)} was ${price(next.last.revealed)}.`;
        const reveal = make('div', 'skin-price', price(0));
        board.querySelector('.guess-buttons')?.replaceWith(reveal);
        $('streak').textContent = next.score;
        await animatePrice(reveal, next.last.revealed);
        await delay(280);
        if (!next.ended) {
          board.classList.add('shift');
          await delay(280);
        }
      }
      install(next, true);
      clearProblem();
      if (keyboard && !next.ended) board.querySelector('button')?.focus({ preventScroll: true });
    } catch (error) {
      // An interrupted reply may follow a committed answer. Resume before accepting another guess.
      problem(error, () => resume(id));
    } finally {
      busy(false);
      if (retrier) {
        for (const control of board.querySelectorAll('button')) control.disabled = true;
      }
    }
  }

  $('retry-game').addEventListener('click', () => retrier?.());
  $('replay').addEventListener('click', start);
  $('pause').addEventListener('click', () => {
    dialog.returnValue = 'continue';
    dialog.showModal();
  });
  dialog.addEventListener('close', async () => {
    if (dialog.returnValue !== 'leave' || game?.ended) return;
    busy(true);
    try {
      await api(`/session/${game.id}/abandon`, {});
      storageSet(key, null);
      location.href = '../';
    } catch (error) {
      problem(error, () => resume(game.id));
    } finally {
      busy(false);
    }
  });

  $('submit-score').addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    button.disabled = true;
    try {
      name = $('display-name').value;
      const published = await api(`/session/${game.id}/submit`, { name });
      game.submitted = true;
      $('submit-score').hidden = true;
      const rank = published.rank ? ` Your best verified result ranks #${published.rank}.` : '';
      notice('result-status', 'Score published.' + rank);
    } catch (error) {
      notice('result-status', error.message);
    } finally {
      button.disabled = false;
    }
  });

  $('share').addEventListener('click', async () => {
    const text = `I scored ${game.score} in CS2 Higher or Lower (${modes[mode]})! Think you can beat me? ${canonical}`;
    try {
      await navigator.clipboard.writeText(text);
      notice('result-status', 'Share message copied.');
    } catch {
      notice('result-status', text);
    }
  });

  addEventListener('keydown', event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || dialog.open ||
        event.target.closest('input,select,textarea,[contenteditable]')) return;
    if (game?.ended && event.key === 'Enter' && !event.target.closest('button,a')) {
      event.preventDefault();
      start();
    }
    if (locked || retrier || !game?.round) return;
    const key = event.key.toLowerCase();
    if (['arrowup', 'w', 'arrowdown', 's'].includes(key)) {
      event.preventDefault();
      guess(key === 'arrowup' || key === 'w' ? 'higher' : 'lower');
    }
    if (key === 'escape') $('pause').click();
  });
  addEventListener('visibilitychange', () => { if (!document.hidden && game?.deadline && !game.ended) updateClock(); });
  await profile;
  const previous = storageGet(key);
  if (previous && !startKey && params.get('new') !== '1') await resume(previous);
  else await start();
}

async function rankings() {
  const mode = $('board-mode');
  const period = $('board-period');
  let page = 0;
  let generation = 0;
  mode.value = modeFromURL();
  const requested = params.get('period');
  period.value = ['day', 'week', 'month', 'all'].includes(requested) ? requested : mode.value === 'daily' ? 'day' : 'all';

  async function load() {
    const turn = ++generation;
    $('ranking').hidden = true;
    $('board-pages').hidden = true;
    $('board-play').href = `../play/?mode=${mode.value}&new=1`;
    notice('board-personal');
    notice('board-status', 'Loading rankings…');
    try {
      const result = await api(`/leaderboard?mode=${mode.value}&period=${period.value}&page=${page}`);
      if (turn !== generation) return;
      const reset = result.resets ? ` Resets ${dateTime.format(result.resets)} UTC.` : '';
      notice('board-status', (result.entries.length ? 'Verified scores.' : 'No verified scores in this period yet.') + reset);
      const rows = result.entries.map(entry => {
        const row = make('tr', entry.mine ? 'mine' : '');
        row.dataset.rank = entry.rank;
        for (const value of [`#${entry.rank}`, entry.name, entry.score, date.format(entry.ended)]) {
          row.append(make('td', '', value));
        }
        return row;
      });
      $('ranking-body').replaceChildren(...rows);
      $('ranking').hidden = !rows.length;
      $('board-pages').hidden = page === 0 && !result.hasMore;
      $('board-prev').disabled = page === 0;
      $('board-next').disabled = !result.hasMore;
      $('board-page').textContent = `Page ${page + 1}`;
      if (result.mine) notice('board-personal', `Your rank #${result.mine.rank} · Streak ${result.mine.score}`);
    } catch (error) {
      if (turn !== generation) return;
      notice('board-status', error.message + ' ');
      const retry = make('button', 'quiet', 'Retry');
      retry.addEventListener('click', load);
      $('board-status').append(retry);
    }
  }

  function change() {
    page = 0;
    const query = new URLSearchParams({ mode: mode.value, period: period.value });
    history.replaceState(null, '', '?' + query);
    load();
  }
  mode.addEventListener('change', () => {
    if (mode.value === 'daily') period.value = 'day';
    change();
  });
  period.addEventListener('change', change);
  $('board-prev').addEventListener('click', () => { page--; load(); });
  $('board-next').addEventListener('click', () => { page++; load(); });
  await load();
}

const page = document.body.dataset.page;
if (page === 'home') home();
if (page === 'play') play();
if (page === 'leaderboards') rankings();
