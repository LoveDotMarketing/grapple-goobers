// Rogue-like mode screens: the shop between rounds, your Goober's build, and the little in-round HUD.
import { WEAPONS, GUN_COUNT } from '/shared/constants.js';
import { RG, WMODS, ABILITIES, AMODS, AUGMENTS, STATS, POWERS, CLASSES, CLASS_UP, GMODS, MYTHICS, KIND_NAME, bodyStats, gunFor, abilityFor, offerInfo, stacks, augCount, powCount, priceOf, MUTATORS, isHot, rerollCost } from '/shared/rogue.js';
import { $, esc, show } from './ui.js';
import { sfx } from './audio.js';

const pct = v => (v >= 1 ? '+' : '') + Math.round((v - 1) * 100) + '%';
const chip = (I, n = 1) => `<span class="chip" title="${esc(I.desc)}">${I.icon} ${esc(I.name)}${n > 1 ? ' <b>×' + n + '</b>' : ''}</span>`;
const chips = (list, T) => stacks(list).map(([k, n]) => chip(T[k], n)).join('');
// what the chooser button says about putting modifier k on a list that already holds some
const slotNote = (list, k, limit, T) => { const st = stacks(list); return (list || []).includes(k) ? ' (stacks)' : st.length >= limit ? ` (replaces ${T[st[0][0]].name}${st[0][1] > 1 ? ' ×' + st[0][1] : ''})` : ''; };

// Everything your Goober has: numbers, guns with their modifiers, abilities with theirs, augments.
export function buildHtml(rg) {
  const b = rg.b, st = bodyStats(b);
  let guns = '';
  for (let w = 0; w < GUN_COUNT; w++) {
    if (!(rg.inv & (1 << w))) continue;
    const W = WEAPONS[w], G = gunFor(w, b, false), mods = (chips(b.mods[w], WMODS) + ((b.gmods && b.gmods[w]) || []).map(k => `<span class="chip t${GMODS[k].tier}" title="${esc(GMODS[k].desc)}">${GMODS[k].icon} ${esc(GMODS[k].name)}</span>`).join('')) || '<span class="none">no modifiers</span>';
    guns += `<div class="brow"><b>${W.icon} ${esc(W.silly)}</b><small>${Math.round(G.dmg * (G.pellets || 1))} dmg · ${(1 / G.cd).toFixed(1)}/s</small><div>${mods}</div></div>`;
  }
  const abil = [0, 1].map(s => {
    const k = b.abil[s], key = s ? 'E' : 'Q';
    if (!k) return `<div class="brow"><b><kbd>${key}</kbd> empty</b><small>buy an ability in the shop</small></div>`;
    const A = abilityFor(k, b), mods = chips(b.amods[k], AMODS) || '<span class="none">no modifiers</span>';
    return `<div class="brow"><b><kbd>${key}</kbd> ${A.icon} ${esc(A.name)}</b><small>${esc(A.desc)} · every ${A.cd.toFixed(1)} s</small><div>${mods}</div></div>`;
  }).join('');
  const augs = chips(b.augs, AUGMENTS) || '<span class="none">none yet</span>';
  const found = STATS.map((S, i) => b.stats[i] && S.key !== 'reroll' ? `<span class="chip">${S.icon} ×${b.stats[i]}</span>` : '').join('') || '<span class="none">none yet - look for glowing icons on the map</span>';
  const C = b.cls && CLASSES[b.cls], extra = (b.xcls || []).map(k => CLASSES[k]).filter(Boolean);
  const cls = C ? `<div class="brow"><b>${C.icon} ${esc(C.name)}${b.clsUp ? ' ⬆️ powered up' : ''}</b><small>${esc(b.clsUp ? CLASS_UP[b.cls] : C.desc)}</small></div>` +
    extra.map(X => `<div class="brow"><b>${X.icon} ${esc(X.name)} <span class="none">(extra class)</span></b><small>${esc(X.desc)}</small></div>`).join('') : `<span class="none">you choose a class before round ${RG.classRound}</span>`;
  const pows = stacks(b.pows).map(([k, n]) => `<div class="brow"><b>${POWERS[k].icon} ${esc(POWERS[k].name)}${n > 1 ? ' ×' + n : ''}</b><small>${esc(POWERS[k].desc)}${n > 1 ? ' · each extra copy: ' + esc(POWERS[k].per) : ''}</small></div>`).join('') || '<span class="none">none yet</span>';
  return `<div class="bstats"><span>❤️ ${st.maxHp}</span><span>👟 ${pct(st.speed)}</span><span>💪 ${pct(st.dmg)}</span><span>⚡ ${pct(st.rate)}</span><span>🦘 ${pct(st.jump)}</span></div>
    <h4>Class</h4>${cls}${b.myth ? `<h4>Mythic power</h4><div class="brow"><b>${MYTHICS[b.myth].icon} ${esc(MYTHICS[b.myth].name)}</b><small>${esc(MYTHICS[b.myth].desc)}</small></div>` : ''}<h4>Powers</h4>${pows}<h4>Guns</h4>${guns}<h4>Abilities</h4>${abil}<h4>Augments</h4><div class="chips">${augs}</div><h4>B-O-N-K letters (spelled ${b.bonkN || 0} of 3 times)</h4><div class="chips">${b.bonk ? '<span class="chip">✅ All three rewards earned. Letters are worth gold now</span>' : [...'BONK'].map((ch, i) => `<span class="chip" style="opacity:${b.letters & (1 << i) ? 1 : 0.3}">${ch}</span>`).join('') + ` <span class="none">next reward: ${['a bonus class choice', 'double the stacks of one power', 'a mythic power'][b.bonkN || 0]}</span>`}</div><h4>Found on the map</h4><div class="chips">${found}</div>`;
}

let pick = null; // an offer waiting for "where does it go?": { src: 'draft' | 'shop', i, c }
export function initShop(h) {
  const click = src => e => {
    const ban = e.target.closest('[data-ban]');
    if (ban) { pick = null; h.banish(src, Number(ban.dataset.ban)); sfx.nope(); return; } // the little 🚫 on a card
    const el = e.target.closest('[data-i]'); if (!el || el.classList.contains('no')) return;
    const i = Number(el.dataset.i), o = (src === 'draft' ? h.rg().draft : h.rg().offers)[i];
    if (o.c === 'gun' || o.c === 'aug' || o.c === 'pow' || o.c === 'gmod') { h.take(src, i); pick = null; } else { pick = { src, i, c: o.c }; h.redraw(); }
    sfx.tick();
  };
  $('shopDraft').onclick = click('draft');
  $('shopOffers').onclick = click('shop');
  $('shopPick').onclick = e => {
    const el = e.target.closest('[data-to]'); if (!el || !pick) return;
    const to = el.dataset.to;
    h.take(pick.src, pick.i, pick.c === 'amod' ? to : Number(to)); pick = null; sfx.pickup();
  };
  $('draftReroll').onclick = () => { pick = null; h.reroll('draft'); sfx.tick(); };
  $('shopReroll').onclick = () => { pick = null; h.reroll('shop'); sfx.tick(); };
  $('shopReady').onclick = () => { h.ready(); sfx.go(); };
  $('shopBonk').onclick = e => { const el = e.target.closest('[data-dbl],[data-myth]'); if (!el) return; if (el.dataset.dbl) h.dbl(el.dataset.dbl); else h.myth(el.dataset.myth); sfx.win(); };
  $('shopClass').onclick = e => { const el = e.target.closest('[data-cls]'); if (el) { if (el.dataset.two) h.cls2(el.dataset.cls); else h.cls(el.dataset.cls); sfx.saved(); } };
}
export function resetShop() { pick = null; }

let own = null; // my build, so a card can say "you have 2"
const card = (o, i, cls, foot, picked) => {
  const I = offerInfo(o), have = !own ? 0 : o.c === 'aug' ? augCount(own, o.k) : o.c === 'pow' ? powCount(own, o.k) : 0;
  if (o.c === 'pow' && have) I.desc = 'Stack it: ' + POWERS[o.k].per;
  const canBan = own && own.banish > 0 && !cls.includes('no') || (own && own.banish > 0 && cls.includes('poor'));
  return `<div class="offer ${o.c} ${I.tier ? 't' + I.tier : ''} ${cls} ${picked ? 'picked' : ''}" data-i="${i}">${canBan ? `<u class="ban" data-ban="${i}" title="Banish: never offer me this again this match">🚫</u>` : ''}<em>${own && isHot(own, o) ? '🔥 HOT · ' : ''}${I.tag}${have ? ' · you have ' + have : ''}</em><span>${I.icon}</span><b>${esc(I.name)}</b><small>${esc(I.desc)}</small><i>${foot}</i></div>`;
};
export function renderShop(S) {
  const rg = S.rg; if (!rg) return;
  const b = rg.b, n = S.shopNext || {}, draft = rg.draft || [], taken = draft.some(o => o.sold);
  own = b;
  // class pick: a one-time choice in the shop before round 3
  show('shopClassBox', !!rg.need || !!rg.need2);
  $('shopClassTitle').textContent = rg.need2 ? `🎓 Class choice${b.pend > 1 ? ' (' + b.pend + ' waiting)' : ''}: ${b.clsUp ? 'add another class' : 'power up your class, OR add another class'} (for keeps)` : '🎓 Choose your class! (it is for keeps)';
  if (rg.need2 && b.cls) { // power up the class you have, or take a second one at normal strength
    const C = CLASSES[b.cls];
    $('shopClass').innerHTML = (b.clsUp ? '' : `<div class="offer cls up" data-cls="up" data-two="1"><span>${C.icon}⬆️</span><b>Power up ${esc(C.name)}</b><small>${esc(CLASS_UP[b.cls])}</small></div>`) + // a class can only be powered up once
      Object.entries(CLASSES).filter(([k]) => k !== b.cls && !(b.xcls || []).includes(k)).map(([k, X]) => `<div class="offer cls" data-cls="${k}" data-two="1"><span>${X.icon}</span><b>+ ${esc(X.name)}</b><small>${esc(X.desc)}</small></div>`).join('');
  } else if (rg.need) $('shopClass').innerHTML = Object.entries(CLASSES).map(([k, C]) => `<div class="offer cls" data-cls="${k}"><span>${C.icon}</span><b>${esc(C.name)}</b><small>${esc(C.desc)}</small></div>`).join('');
  $('shopTitle').textContent = `Round ${n.next || '?'} of ${n.of || RG.rounds}: ${KIND_NAME[n.kind] || ''}` + (n.gold2 ? '  💰 DOUBLE GOLD!' : '');
  $('shopMut').innerHTML = MUTATORS[b.mut] ? `This match: <b>${MUTATORS[b.mut].icon} ${esc(MUTATORS[b.mut].name)}</b> · ${esc(MUTATORS[b.mut].desc)} · 🔥 = hot item, 30% off` : '';
  // the free pick: one of three
  $('draftTitle').textContent = taken ? '🎁 Free pick taken!' : '🎁 Free pick: choose ONE of these';
  $('shopDraft').innerHTML = draft.map((o, i) => card(o, i, o.sold ? 'got no' : taken ? 'sold no' : '', o.sold ? 'YOURS' : taken ? '' : 'FREE', pick && pick.src === 'draft' && pick.i === i)).join('');
  $('draftReroll').textContent = `🎲 Different picks (${b.rerolls} re-roll${b.rerolls === 1 ? '' : 's'} left)`; $('draftReroll').disabled = taken || b.rerolls < 1;
  $('shopGold').textContent = `🪙 ${b.gold} gold   ⭐ ${b.score} score   🎲 ${b.rerolls}   🚫 ${b.banish} banish${b.banish === 1 ? '' : 'es'}`;
  // B-O-N-K rewards 2 and 3 waiting to be chosen
  let bk = '';
  if (b.pendDouble > 0) {
    const st = stacks(b.pows);
    bk += `<div class="draftHead"><b>🅱️ B-O-N-K reward: DOUBLE the stacks of one power</b></div><div class="bonkRow">` +
      (st.length ? st.map(([k, n]) => `<div class="offer pow" data-dbl="${k}"><span>${POWERS[k].icon}</span><b>${esc(POWERS[k].name)}</b><small>×${n} becomes ×${n * 2}</small></div>`).join('') : '<span class="none">You have no powers yet. Buy or pick one now, or you get 150 gold instead when the round starts.</span>') + '</div>';
  }
  if (b.pendMyth) bk += `<div class="draftHead"><b>🅱️ B-O-N-K reward: choose a MYTHIC power</b></div><div class="bonkRow">` +
    b.pendMyth.map(k => `<div class="offer myth" data-myth="${k}"><span>${MYTHICS[k].icon}</span><b>${esc(MYTHICS[k].name)}</b><small>${esc(MYTHICS[k].desc)}</small></div>`).join('') + '</div>';
  $('shopBonk').innerHTML = bk; show('shopBonk', !!bk);
  $('shopOffers').innerHTML = rg.offers.map((o, i) => { const cost = priceOf(o, b); return card(o, i, o.sold ? 'sold no' : b.gold < cost ? 'poor no' : '', o.sold ? 'SOLD' : '🪙 ' + cost, pick && pick.src === 'shop' && pick.i === i); }).join('');
  let ph = '';
  const po = pick && (pick.src === 'draft' ? draft : rg.offers)[pick.i];
  if (po && !po.sold && !(pick.src === 'draft' && taken)) {
    const I = offerInfo(po);
    if (pick.c === 'wmod') {
      ph = `Put <b>${I.icon} ${esc(I.name)}</b> on which gun? ` + WEAPONS.map((W, w) => !(rg.inv & (1 << w)) ? '' :
        `<button class="mini" data-to="${w}">${W.icon} ${esc(W.silly)}${slotNote(b.mods[w], po.k, RG.modsPerGun, WMODS)}</button>`).join('');
    } else if (pick.c === 'abil') {
      ph = `Put <b>${I.icon} ${esc(I.name)}</b> on which key? ` + [0, 1].map(s => `<button class="mini" data-to="${s}">${s ? 'E' : 'Q'}${b.abil[s] ? ' (replaces ' + esc(ABILITIES[b.abil[s]].name) + ')' : ' (empty)'}</button>`).join('');
    } else {
      ph = `Put <b>${I.icon} ${esc(I.name)}</b> on which ability? ` + b.abil.filter(k => k).map(k =>
        `<button class="mini" data-to="${k}">${ABILITIES[k].icon} ${esc(ABILITIES[k].name)}${slotNote(b.amods[k], po.k, RG.modsPerAbility, AMODS)}</button>`).join('');
    }
  } else pick = null;
  $('shopPick').innerHTML = ph; show('shopPick', !!ph);
  $('shopReroll').textContent = b.rerolls > 0 ? `🎲 New shop offers (uses 1 re-roll)` : `🎲 New shop offers (🪙 ${rerollCost(b)})`;
  $('shopReroll').disabled = b.rerolls < 1 && b.gold < rerollCost(b);
  $('shopReady').textContent = rg.ready ? '✅ Ready! Waiting for the others…' : '✅ I am ready'; $('shopReady').disabled = !!rg.ready;
  $('shopBuild').innerHTML = buildHtml(rg);
}

// The in-round corner HUD: gold, score and the two ability keys.
export function hudBuild(S) {
  const rg = S.rg; if (!rg) return;
  $('rgGold').textContent = `🎲 ${rg.b.rerolls}  🪙 ${rg.b.gold}`;
  $('rgBonk').innerHTML = (rg.b.myth ? `<span title="${esc(MYTHICS[rg.b.myth].name)}">${MYTHICS[rg.b.myth].icon}</span> ` : '') + (rg.b.bonk ? '<b class="on">BONK ✓✓✓</b>' : '') + (rg.b.bonk ? '' : `<i>${'✓'.repeat(rg.b.bonkN || 0)}</i>`) + (rg.b.bonk ? '' : [...'BONK'].map((ch, i) => `<b class="${rg.b.letters & (1 << i) ? 'on' : ''}">${ch}</b>`).join('')); $('rgScore').textContent = `⭐ ${rg.b.score}`;
  $('rgPows').innerHTML = (rg.b.cls ? `<span title="${esc(CLASSES[rg.b.cls].name)}">${CLASSES[rg.b.cls].icon}${rg.b.clsUp ? '<b>⬆</b>' : ''}</span>` : '') + (rg.b.xcls || []).map(k => `<span>${CLASSES[k].icon}</span>`).join('') + stacks(rg.b.pows).map(([k, n]) => `<span>${POWERS[k].icon}${n > 1 ? '<b>' + n + '</b>' : ''}</span>`).join('');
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
