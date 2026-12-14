// Rogue-like mode screens: the shop between rounds, your Goober's build, and the little in-round HUD.
import { WEAPONS, GUN_COUNT } from '/shared/constants.js';
import { RG, WMODS, ABILITIES, AMODS, AUGMENTS, STATS, KIND_NAME, bodyStats, gunFor, abilityFor, offerInfo } from '/shared/rogue.js';
import { $, esc, show } from './ui.js';
import { sfx } from './audio.js';

const pct = v => (v >= 1 ? '+' : '') + Math.round((v - 1) * 100) + '%';
const chip = (I, extra = '') => `<span class="chip" title="${esc(I.desc)}">${I.icon} ${esc(I.name)}${extra}</span>`;

// Everything your Goober has: numbers, guns with their modifiers, abilities with theirs, augments.
export function buildHtml(rg) {
  const b = rg.b, st = bodyStats(b);
  let guns = '';
  for (let w = 0; w < GUN_COUNT; w++) {
    if (!(rg.inv & (1 << w))) continue;
    const W = WEAPONS[w], G = gunFor(w, b, false), mods = (b.mods[w] || []).map(k => chip(WMODS[k])).join('') || '<span class="none">no modifiers</span>';
    guns += `<div class="brow"><b>${W.icon} ${esc(W.silly)}</b><small>${Math.round(G.dmg * (G.pellets || 1))} dmg · ${(1 / G.cd).toFixed(1)}/s</small><div>${mods}</div></div>`;
  }
  const abil = [0, 1].map(s => {
    const k = b.abil[s], key = s ? 'E' : 'Q';
    if (!k) return `<div class="brow"><b><kbd>${key}</kbd> empty</b><small>buy an ability in the shop</small></div>`;
    const A = abilityFor(k, b), mods = (b.amods[k] || []).map(m => chip(AMODS[m])).join('') || '<span class="none">no modifiers</span>';
    return `<div class="brow"><b><kbd>${key}</kbd> ${A.icon} ${esc(A.name)}</b><small>${esc(A.desc)} · every ${A.cd.toFixed(1)} s</small><div>${mods}</div></div>`;
  }).join('');
  const augs = b.augs.map(k => chip(AUGMENTS[k])).join('') || '<span class="none">none yet</span>';
  const found = STATS.map((S, i) => b.stats[i] ? `<span class="chip">${S.icon} ×${b.stats[i]}</span>` : '').join('') || '<span class="none">none yet - look for glowing icons on the map</span>';
  return `<div class="bstats"><span>❤️ ${st.maxHp}</span><span>👟 ${pct(st.speed)}</span><span>💪 ${pct(st.dmg)}</span><span>⚡ ${pct(st.rate)}</span><span>🦘 ${pct(st.jump)}</span></div>
    <h4>Guns</h4>${guns}<h4>Abilities</h4>${abil}<h4>Augments</h4><div class="chips">${augs}</div><h4>Found on the map</h4><div class="chips">${found}</div>`;
}

let pick = null; // an offer waiting for "where does it go?"
export function initShop(h) {
  $('shopOffers').onclick = e => {
    const el = e.target.closest('[data-i]'); if (!el || el.classList.contains('no')) return;
    const i = Number(el.dataset.i), o = h.rg().offers[i];
    if (o.c === 'gun' || o.c === 'aug') { h.buy(i); pick = null; } else { pick = { i, c: o.c }; h.redraw(); }
    sfx.tick();
  };
  $('shopPick').onclick = e => {
    const el = e.target.closest('[data-to]'); if (!el || !pick) return;
    const to = el.dataset.to;
    h.buy(pick.i, pick.c === 'amod' ? to : Number(to)); pick = null; sfx.pickup();
  };
  $('shopReroll').onclick = () => { pick = null; h.reroll(); sfx.tick(); };
  $('shopReady').onclick = () => { h.ready(); sfx.go(); };
}
export function resetShop() { pick = null; }

export function renderShop(S) {
  const rg = S.rg; if (!rg) return;
  const b = rg.b, n = S.shopNext || {};
  $('shopTitle').textContent = `Round ${n.next || '?'} of ${n.of || RG.rounds}: ${KIND_NAME[n.kind] || ''}`;
  $('shopGold').textContent = `🪙 ${b.gold} gold   ⭐ ${b.score} score`;
  $('shopOffers').innerHTML = rg.offers.map((o, i) => {
    const I = offerInfo(o), cost = RG.price[o.c], poor = b.gold < cost;
    return `<div class="offer ${o.c} ${o.sold ? 'sold no' : poor ? 'poor no' : ''} ${pick && pick.i === i ? 'picked' : ''}" data-i="${i}">
      <em>${I.tag}</em><span>${I.icon}</span><b>${esc(I.name)}</b><small>${esc(I.desc)}</small><i>${o.sold ? 'SOLD' : '🪙 ' + cost}</i></div>`;
  }).join('');
  let ph = '';
  if (pick && rg.offers[pick.i] && !rg.offers[pick.i].sold) {
    const I = offerInfo(rg.offers[pick.i]);
    if (pick.c === 'wmod') {
      ph = `Put <b>${I.icon} ${esc(I.name)}</b> on which gun? ` + WEAPONS.map((W, w) => !(rg.inv & (1 << w)) ? '' :
        `<button class="mini" data-to="${w}" ${(b.mods[w] || []).includes(rg.offers[pick.i].k) ? 'disabled' : ''}>${W.icon} ${esc(W.silly)}${(b.mods[w] || []).length >= RG.modsPerGun ? ' (replaces oldest)' : ''}</button>`).join('');
    } else if (pick.c === 'abil') {
      ph = `Put <b>${I.icon} ${esc(I.name)}</b> on which key? ` + [0, 1].map(s => `<button class="mini" data-to="${s}">${s ? 'E' : 'Q'}${b.abil[s] ? ' (replaces ' + esc(ABILITIES[b.abil[s]].name) + ')' : ' (empty)'}</button>`).join('');
    } else {
      ph = `Put <b>${I.icon} ${esc(I.name)}</b> on which ability? ` + b.abil.filter(k => k).map(k =>
        `<button class="mini" data-to="${k}" ${(b.amods[k] || []).includes(rg.offers[pick.i].k) ? 'disabled' : ''}>${ABILITIES[k].icon} ${esc(ABILITIES[k].name)}${(b.amods[k] || []).length >= RG.modsPerAbility ? ' (replaces oldest)' : ''}</button>`).join('');
    }
  } else pick = null;
  $('shopPick').innerHTML = ph; show('shopPick', !!ph);
  $('shopReroll').textContent = `🎲 New offers (🪙 ${RG.price.reroll})`; $('shopReroll').disabled = b.gold < RG.price.reroll;
  $('shopReady').textContent = rg.ready ? '✅ Ready! Waiting for the others…' : '✅ I am ready'; $('shopReady').disabled = !!rg.ready;
  $('shopBuild').innerHTML = buildHtml(rg);
}

// The in-round corner HUD: gold, score and the two ability keys.
export function hudBuild(S) {
  const rg = S.rg; if (!rg) return;
  $('rgGold').textContent = `🪙 ${rg.b.gold}`; $('rgScore').textContent = `⭐ ${rg.b.score}`;
  for (const s of [0, 1]) {
    const k = rg.b.abil[s], el = $('ab' + s);
    el.classList.toggle('empty', !k);
    el.querySelector('span').textContent = k ? ABILITIES[k].icon : '';
  }
}
export function hudCooldowns(now, at, total) {
  for (const s of [0, 1]) {
    const left = at[s] - now;
    $('ab' + s).querySelector('i').style.height = (left > 0 && total[s] ? Math.min(100, left / total[s] * 100) : 0) + '%';
    $('ab' + s).querySelector('u').textContent = left > 0 ? Math.ceil(left / 1000) : '';
  }
}
