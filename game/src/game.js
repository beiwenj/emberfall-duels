// Emberfall Duels — an original deckbuilding card battler.
// You are a duelist of the Ember Court. Win three duels in a row; after each
// victory draft one new card into your deck. Enemies telegraph their intent,
// so every turn is a small puzzle: spend your 3 energy on damage, block, or
// setup — but never all three. Fully offline, no assets, seeded RNG.

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // start | play | reward | end (screenshot states)

// ---------- seeded RNG (mulberry32) ----------
let seed = (parseInt(params.get('seed') || '0', 10) || (Math.random() * 2 ** 31)) >>> 0;
function rnd() {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (a) => a[Math.floor(rnd() * a.length)];
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- tiny WebAudio blips (no audio files) ----------
let audio = null;
function blip(freq, dur = 0.12, type = 'triangle', gain = 0.08) {
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch { /* sound is optional */ }
}
const sfx = {
  play: () => blip(520, 0.1), hit: () => blip(150, 0.18, 'sawtooth', 0.06),
  block: () => blip(300, 0.14, 'square', 0.04), heal: () => { blip(660); setTimeout(() => blip(880), 90); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => blip(f, 0.22), i * 130)),
  lose: () => [392, 330, 262].forEach((f, i) => setTimeout(() => blip(f, 0.3), i * 180)),
};

// ---------- card pool ----------
// kind: attack | skill | power. Effects are resolved in playCard().
const CARDS = {
  strike:   { name: 'Ember Strike', art: '🔥', kind: 'attack', cost: 1, rarity: 'Starter',
              text: 'Deal <b>7</b> damage.', dmg: 7 },
  guard:    { name: 'Aegis Guard', art: '🛡️', kind: 'skill', cost: 1, rarity: 'Starter',
              text: 'Gain <b>8</b> Block.', block: 8 },
  jab:      { name: 'Quick Jab', art: '⚡', kind: 'attack', cost: 0, rarity: 'Common',
              text: 'Deal <b>4</b> damage.', dmg: 4 },
  cleave:   { name: 'Cinder Cleave', art: '🪓', kind: 'attack', cost: 2, rarity: 'Common',
              text: 'Deal <b>13</b> damage.', dmg: 13 },
  wall:     { name: 'Stonewall', art: '🧱', kind: 'skill', cost: 2, rarity: 'Common',
              text: 'Gain <b>15</b> Block.', block: 15 },
  focus:    { name: 'Battle Focus', art: '🎯', kind: 'skill', cost: 1, rarity: 'Common',
              text: 'Draw <b>2</b> cards.', draw: 2 },
  sunder:   { name: 'Sunder', art: '💥', kind: 'attack', cost: 1, rarity: 'Uncommon',
              text: 'Deal <b>6</b> damage. Apply <b>2</b> Vulnerable.', dmg: 6, vuln: 2 },
  mend:     { name: 'Ember Mend', art: '🌿', kind: 'skill', cost: 1, rarity: 'Uncommon',
              text: 'Heal <b>7</b> HP.', heal: 7 },
  surge:    { name: 'Adrenal Surge', art: '🌊', kind: 'skill', cost: 0, rarity: 'Uncommon',
              text: 'Gain <b>1</b> Energy. Draw <b>1</b> card.', energy: 1, draw: 1 },
  flurry:   { name: 'Twin Flurry', art: '🗡️', kind: 'attack', cost: 1, rarity: 'Uncommon',
              text: 'Deal <b>4</b> damage <b>twice</b>.', dmg: 4, hits: 2 },
  bulwark:  { name: 'Iron Bulwark', art: '🏰', kind: 'skill', cost: 1, rarity: 'Uncommon',
              text: 'Gain <b>6</b> Block and <b>2</b> Thorns.', block: 6, thorns: 2 },
  wrath:    { name: 'Kindled Wrath', art: '🌋', kind: 'power', cost: 1, rarity: 'Rare',
              text: 'Gain <b>2</b> Strength for this duel.', strength: 2 },
  phoenix:  { name: 'Phoenix Heart', art: '🦚', kind: 'power', cost: 2, rarity: 'Rare',
              text: 'Heal <b>10</b>. Gain <b>2</b> Strength.', heal: 10, strength: 2 },
  execute:  { name: 'Final Verdict', art: '⚖️', kind: 'attack', cost: 2, rarity: 'Rare',
              text: 'Deal <b>10</b> damage, <b>double</b> if the foe is below half HP.', dmg: 10, execute: true },
  aegis2:   { name: 'Mirror Aegis', art: '🪞', kind: 'skill', cost: 1, rarity: 'Rare',
              text: 'Gain Block equal to the foe’s intent, up to <b>14</b>.', mirror: true },
};
const DRAFT_POOL = Object.keys(CARDS).filter((id) => CARDS[id].rarity !== 'Starter');

// ---------- enemies: each telegraphs one intent per turn ----------
const ENEMIES = [
  { name: 'Ashfang Pup', art: '🐺', sub: 'It bites first and asks nothing.', hp: 42,
    moves: [{ kind: 'attack', dmg: 7, label: 'Bite' }, { kind: 'attack', dmg: 10, label: 'Lunge' },
            { kind: 'buff', str: 2, label: 'Howl (+2 Strength)' }] },
  { name: 'Cinder Witch', art: '🧙‍♀️', sub: 'Her hexes smoulder under your skin.', hp: 58,
    moves: [{ kind: 'attack', dmg: 9, label: 'Hex Bolt' }, { kind: 'attack', dmg: 6, hits: 2, label: 'Twin Hex' },
            { kind: 'debuff', vuln: 2, label: 'Curse (you take +50%)' }, { kind: 'heal', amt: 9, label: 'Kindle (heals 9)' }] },
  { name: 'The Ember King', art: '👑', sub: 'Champion of the Court. Undefeated. Smug.', hp: 88,
    moves: [{ kind: 'attack', dmg: 13, label: 'Royal Cleave' }, { kind: 'attack', dmg: 7, hits: 3, label: 'Flurry of Sparks' },
            { kind: 'buff', str: 3, label: 'Coronation (+3 Strength)' }, { kind: 'attack', dmg: 18, label: 'Executioner’s Arc' }] },
];

// ---------- game state ----------
let S;
function newRun() {
  S = {
    screen: 'title', duel: 0, turn: 1, busy: false,
    hero: { hp: 62, maxHp: 62, block: 0, strength: 0, thorns: 0, vuln: 0 },
    enemy: null, energy: 3, maxEnergy: 3,
    deck: [], hand: [], drawPile: [], discard: [],
    log: [], stats: { played: 0, damage: 0, blocked: 0, turns: 0 },
  };
  // starter deck: 5 strikes, 4 guards, 1 jab
  S.deck = ['strike', 'strike', 'strike', 'strike', 'strike', 'guard', 'guard', 'guard', 'guard', 'jab'];
}
function log(html, cls = '') {
  S.log.push(`<div class="${cls}">${html}</div>`);
  if (S.log.length > 5) S.log.shift();
}
function startDuel(i) {
  const e = ENEMIES[i];
  S.duel = i; S.turn = 1; S.screen = 'battle';
  S.enemy = { ...e, hp: e.hp, maxHp: e.hp, block: 0, strength: 0, vuln: 0, intent: pick(e.moves) };
  S.hero.block = 0; S.hero.strength = 0; S.hero.thorns = 0; S.hero.vuln = 0;
  S.drawPile = shuffle([...S.deck]); S.hand = []; S.discard = [];
  S.log = [];
  log(`<b>Duel ${i + 1}:</b> ${e.name} steps into the ring.`, 'gold');
  log('Play cards, then end your turn. Watch the intent!', 'dim');
  beginTurn(true);
}
function draw(n) {
  for (let k = 0; k < n; k++) {
    if (!S.drawPile.length) { S.drawPile = shuffle(S.discard); S.discard = []; }
    if (S.drawPile.length && S.hand.length < 8) S.hand.push(S.drawPile.pop());
  }
}
function beginTurn(first = false) {
  S.energy = S.maxEnergy;
  S.hero.block = 0;
  if (S.hero.vuln > 0 && !first) S.hero.vuln--;
  draw(5);
  render();
}
function damageEnemy(base, hits = 1) {
  let total = 0;
  for (let h = 0; h < hits; h++) {
    let d = base + S.hero.strength;
    if (S.enemy.vuln > 0) d = Math.floor(d * 1.5);
    const absorbed = Math.min(S.enemy.block, d);
    S.enemy.block -= absorbed; d -= absorbed;
    S.enemy.hp -= d; total += d;
  }
  S.stats.damage += total;
  return total;
}
function damageHero(base, hits = 1) {
  let total = 0;
  for (let h = 0; h < hits; h++) {
    let d = base + S.enemy.strength;
    if (S.hero.vuln > 0) d = Math.floor(d * 1.5);
    const absorbed = Math.min(S.hero.block, d);
    S.hero.block -= absorbed; S.stats.blocked += absorbed; d -= absorbed;
    S.hero.hp -= d; total += d;
    if (S.hero.thorns > 0 && d > 0) S.enemy.hp -= S.hero.thorns;
  }
  return total;
}
function fx(sel, cls, text) {
  const el = document.querySelector(sel);
  if (!el) return;
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  if (text) {
    const f = document.createElement('div');
    f.className = 'floaty'; f.textContent = text; el.appendChild(f);
    setTimeout(() => f.remove(), 1150);
  }
}
function playCard(idx) {
  if (S.busy || S.screen !== 'battle') return;
  const id = S.hand[idx], c = CARDS[id];
  if (!c || c.cost > S.energy) { blip(180, 0.08, 'square', 0.03); return; }
  S.energy -= c.cost;
  S.hand.splice(idx, 1);
  S.discard.push(id);
  S.stats.played++;
  sfx.play();
  const notes = [];
  if (c.dmg) {
    let base = c.dmg;
    if (c.execute && S.enemy.hp < S.enemy.maxHp / 2) base *= 2;
    const dealt = damageEnemy(base, c.hits || 1);
    notes.push(`dealt <b>${dealt}</b> damage`);
    sfx.hit(); fx('.fighter.enemy', 'shake', `-${dealt}`);
  }
  if (c.block) { S.hero.block += c.block; notes.push(`gained <b>${c.block}</b> Block`); sfx.block(); }
  if (c.mirror) {
    const intent = S.enemy.intent;
    const amt = Math.min(14, intent.kind === 'attack' ? (intent.dmg + S.enemy.strength) * (intent.hits || 1) : 6);
    S.hero.block += amt; notes.push(`mirrored the intent for <b>${amt}</b> Block`); sfx.block();
  }
  if (c.heal) {
    const healed = Math.min(c.heal, S.hero.maxHp - S.hero.hp);
    S.hero.hp += healed; notes.push(`healed <b>${healed}</b>`); sfx.heal();
    fx('.fighter.hero', 'flash', `+${healed}`);
  }
  if (c.draw) { draw(c.draw); notes.push(`drew <b>${c.draw}</b>`); }
  if (c.energy) { S.energy += c.energy; notes.push(`gained <b>${c.energy}</b> Energy`); }
  if (c.vuln) { S.enemy.vuln += c.vuln; notes.push(`applied <b>${c.vuln}</b> Vulnerable`); }
  if (c.strength) { S.hero.strength += c.strength; notes.push(`gained <b>${c.strength}</b> Strength`); }
  if (c.thorns) { S.hero.thorns += c.thorns; notes.push(`gained <b>${c.thorns}</b> Thorns`); }
  log(`<b>${c.name}</b> — ${notes.join(', ')}.`, c.dmg ? 'hit' : 'good');
  if (S.enemy.hp <= 0) return winDuel();
  render();
}
function endTurn() {
  if (S.busy || S.screen !== 'battle') return;
  S.busy = true; S.stats.turns++;
  S.discard.push(...S.hand); S.hand = [];
  if (S.enemy.vuln > 0) S.enemy.vuln--;
  render();
  setTimeout(() => {
    const m = S.enemy.intent;
    if (m.kind === 'attack') {
      const dealt = damageHero(m.dmg, m.hits || 1);
      log(`<b>${S.enemy.name}</b> uses ${m.label} — you take <b>${dealt}</b>.`, 'hit');
      sfx.hit(); fx('.fighter.hero', 'shake', `-${dealt}`);
    } else if (m.kind === 'buff') {
      S.enemy.strength += m.str;
      log(`<b>${S.enemy.name}</b> uses ${m.label}. Its blows grow heavier.`, 'dim');
    } else if (m.kind === 'debuff') {
      S.hero.vuln += m.vuln;
      log(`<b>${S.enemy.name}</b> curses you — you take 50% more damage.`, 'hit');
    } else if (m.kind === 'heal') {
      const healed = Math.min(m.amt, S.enemy.maxHp - S.enemy.hp);
      S.enemy.hp += healed;
      log(`<b>${S.enemy.name}</b> kindles its embers and heals <b>${healed}</b>.`, 'dim');
      fx('.fighter.enemy', 'flash', `+${healed}`);
    }
    S.enemy.intent = pick(S.enemy.moves);
    S.turn++;
    S.busy = false;
    if (S.enemy.hp <= 0) return winDuel(); // thorns kill
    if (S.hero.hp <= 0) return loseRun();
    beginTurn();
  }, 650);
}
function winDuel() {
  sfx.win();
  if (S.duel >= ENEMIES.length - 1) { S.screen = 'victory'; render(); return; }
  S.screen = 'reward';
  S.rewardChoices = shuffle([...DRAFT_POOL]).slice(0, 3);
  const healed = Math.min(12, S.hero.maxHp - S.hero.hp);
  S.hero.hp += healed;
  S.lastHeal = healed;
  render();
}
function loseRun() { sfx.lose(); S.screen = 'defeat'; render(); }

// ---------- rendering ----------
const esc = (s) => s;
function cardHTML(id, idx, playable) {
  const c = CARDS[id];
  return `<button class="card ${c.kind} ${playable ? '' : 'unplayable'}"
      ${idx !== null ? `data-play="${idx}"` : `data-draft="${id}"`}
      aria-label="${c.name}, cost ${c.cost}">
    <span class="cost">${c.cost}</span>
    <span class="art">${c.art}</span>
    <h4>${c.name}</h4>
    <span class="type">${c.kind}</span>
    <p>${c.text}</p>
    <span class="rarity">${c.rarity}</span>
  </button>`;
}
function badges(f, isHero) {
  const b = [];
  if (f.block > 0) b.push(`<span class="badge block">🛡️ ${f.block} Block</span>`);
  if (f.strength > 0) b.push(`<span class="badge buff">💪 +${f.strength} Strength</span>`);
  if (isHero && f.thorns > 0) b.push(`<span class="badge buff">🌵 ${f.thorns} Thorns</span>`);
  if (f.vuln > 0) b.push(`<span class="badge debuff">💔 Vulnerable ${f.vuln}</span>`);
  return `<div class="badges">${b.join('') || '<span class="badge">—</span>'}</div>`;
}
function header() {
  return `<header>
    <div class="brand">🔥 Emberfall <b>Duels</b></div>
    <div class="hud">
      <span class="pill">❤️ HP <b>${Math.max(0, S.hero.hp)}/${S.hero.maxHp}</b></span>
      <span class="pill">🃏 Deck <b>${S.deck.length} cards</b></span>
      <span class="pill">🏆 Duel <b>${Math.min(S.duel + 1, 3)} of 3</b></span>
      <button class="btn ghost" data-act="restart">↺ New run</button>
    </div>
  </header>`;
}
function renderTitle() {
  app.innerHTML = `${header()}
  <section class="title">
    <div class="sigil">🔥</div>
    <h1>EMBERFALL</h1><h2>Duels of the Ember Court</h2>
    <p>Three duels stand between you and the crown. Your deck is small, your
       energy is scarce, and every foe shows its next move — if you read the
       intent right, you win. After each victory, draft a new card and grow stronger.</p>
    <div class="how">
      <div><h3>⚔️ Spend energy wisely</h3><p>You get 3 energy and 5 cards each turn.
        Attacks, block and setup all compete for the same energy.</p></div>
      <div><h3>👁️ Read the intent</h3><p>The red banner shows exactly what your foe
        will do next. Block the big hit, or race it down before it lands.</p></div>
      <div><h3>🃏 Draft your destiny</h3><p>Win a duel, choose 1 of 3 new cards.
        Vulnerable, Thorns, Strength and Mirror Aegis combos await.</p></div>
    </div>
    <button class="btn" data-act="start">⚔️ Begin the first duel</button>
  </section>`;
}
function renderBattle() {
  const e = S.enemy, h = S.hero;
  const intent = e.intent.kind === 'attack'
    ? `⚔️ <b>${e.intent.label}</b> — ${(e.intent.dmg + e.strength)} damage${e.intent.hits ? ` × ${e.intent.hits}` : ''} incoming`
    : `✨ <b>${e.intent.label}</b> — no attack this turn`;
  app.innerHTML = `${header()}
  <section class="arena">
    <div class="fighter hero">
      <div class="portrait">🦸</div><h3>You, the Challenger</h3>
      <div class="sub">Duelist of the Ember Court</div>
      <div class="bar hero"><i style="width:${Math.max(0, h.hp / h.maxHp * 100)}%"></i>
        <span>${Math.max(0, h.hp)} / ${h.maxHp} HP</span></div>
      ${badges(h, true)}
      <div class="energy" title="Energy">${Array.from({ length: Math.max(S.maxEnergy, S.energy) },
        (_, i) => `<i class="${i < S.energy ? '' : 'spent'}"></i>`).join('')}</div>
    </div>
    <div class="mid">
      <div class="encounter">Duel ${S.duel + 1} · Turn ${S.turn}</div>
      <div class="vs">⚔ VS ⚔</div>
      <div class="log">${S.log.join('')}</div>
    </div>
    <div class="fighter enemy">
      <div class="portrait">${e.art}</div><h3>${e.name}</h3>
      <div class="sub">${e.sub}</div>
      <div class="bar"><i style="width:${Math.max(0, e.hp / e.maxHp * 100)}%"></i>
        <span>${Math.max(0, e.hp)} / ${e.maxHp} HP</span></div>
      ${badges(e, false)}
      <div class="intent">${intent}</div>
    </div>
  </section>
  <section class="handwrap">
    <div class="hand">${S.hand.map((id, i) => cardHTML(id, i, CARDS[id].cost <= S.energy && !S.busy)).join('')}</div>
    <div class="controls">
      <span class="piles">Draw pile <b>${S.drawPile.length}</b> · Discard <b>${S.discard.length}</b></span>
      <button class="btn" data-act="end" ${S.busy ? 'disabled' : ''}>End turn ⏭</button>
      <span class="piles">Energy <b>${S.energy}/${S.maxEnergy}</b> · click a card or press 1–5</span>
    </div>
  </section>`;
}
function renderReward() {
  app.innerHTML = `${header()}
  <section class="center">
    <div style="font-size:56px">🏆</div>
    <h1 class="win">Victory!</h1>
    <p>${ENEMIES[S.duel].name} yields. You recover <b>${S.lastHeal} HP</b> and may
       draft one card into your deck before the next duel.</p>
    <div class="rewardrow">${S.rewardChoices.map((id) => cardHTML(id, null, true)).join('')}</div>
    <button class="btn ghost" data-act="skip">Skip — keep the deck lean</button>
  </section>`;
}
function renderEnd(won) {
  const st = S.stats;
  app.innerHTML = `${header()}
  <section class="center">
    <div style="font-size:64px">${won ? '👑' : '💀'}</div>
    <h1 class="${won ? 'win' : ''}">${won ? 'Champion of Emberfall!' : 'The embers fade…'}</h1>
    <p>${won
      ? 'The Ember King kneels. The Court chants your name, and your deck — every card you drafted — becomes legend.'
      : `You fell in duel ${S.duel + 1} against ${ENEMIES[S.duel].name}. The Court remembers a brave challenger. Draft differently, read the intents, and return.`}</p>
    <div class="stats">
      <div><b>${st.played}</b><span>Cards played</span></div>
      <div><b>${st.damage}</b><span>Damage dealt</span></div>
      <div><b>${st.blocked}</b><span>Damage blocked</span></div>
      <div><b>${st.turns}</b><span>Turns taken</span></div>
      <div><b>${S.deck.length}</b><span>Deck size</span></div>
    </div>
    <button class="btn" data-act="restart">🔥 Duel again</button>
  </section>`;
}
function render() {
  if (S.screen === 'title') renderTitle();
  else if (S.screen === 'battle') renderBattle();
  else if (S.screen === 'reward') renderReward();
  else renderEnd(S.screen === 'victory');
}

// ---------- input ----------
app.addEventListener('click', (ev) => {
  const play = ev.target.closest('[data-play]');
  const draft = ev.target.closest('[data-draft]');
  const act = ev.target.closest('[data-act]')?.dataset.act;
  if (play) return playCard(+play.dataset.play);
  if (draft) {
    S.deck.push(draft.dataset.draft);
    log(`Drafted <b>${CARDS[draft.dataset.draft].name}</b> into your deck.`, 'gold');
    return startDuel(S.duel + 1);
  }
  if (act === 'start') startDuel(0);
  else if (act === 'end') endTurn();
  else if (act === 'skip') startDuel(S.duel + 1);
  else if (act === 'restart') { newRun(); render(); }
});
document.addEventListener('keydown', (ev) => {
  if (S.screen !== 'battle') return;
  if (ev.key >= '1' && ev.key <= '8') playCard(+ev.key - 1);
  else if (ev.key === ' ') { ev.preventDefault(); endTurn(); }
});

// ---------- boot (with deterministic screenshot states) ----------
newRun();
if (SHOT === 'play') {
  startDuel(1);
  S.hero.hp = 47; S.hero.block = 8; S.hero.strength = 2;
  S.enemy.hp = 34; S.enemy.vuln = 2;
  S.hand = ['cleave', 'guard', 'sunder', 'surge', 'flurry'];
  S.energy = 3; S.turn = 4;
  log('<b>Sunder</b> — dealt <b>9</b> damage, applied <b>2</b> Vulnerable.', 'hit');
  log('The Witch is winding up a Twin Hex. Block or finish her?', 'dim');
  render();
} else if (SHOT === 'reward') {
  S.duel = 0; S.hero.hp = 51; S.lastHeal = 12; S.screen = 'reward';
  S.rewardChoices = ['execute', 'wrath', 'aegis2'];
  render();
} else if (SHOT === 'end') {
  S.duel = 2; S.screen = 'victory';
  S.stats = { played: 38, damage: 214, blocked: 96, turns: 17 };
  S.deck.push('sunder', 'wrath');
  render();
} else {
  render();
}
