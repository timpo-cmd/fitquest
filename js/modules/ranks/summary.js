// Part of the workout summary: which ranked lifts got a higher strength score. Owner: Rank Developer.
import { tierLabel } from './logic.js';
import { detailHref, tierPath } from './views.js';

/** gains: result of createRanks().gainsOf(). Returns a card, or null if no lift got stronger. */
export function gainsCard(ctx, gains) {
  const { ui } = ctx;
  if (!gains.length) return null;
  return ui.card({ title: 'Stronger', subtitle: 'Strength score before and after this workout' }, ui.h('ul', { class: 'fq-list' }, gains.map((g) => {
    const first = g.previousScore === null;
    return ui.h('li', {}, ui.h('a', { class: ['ranks-gain', `ranks-tier--${g.tier}`], href: detailHref(g.exerciseId) },
      ui.h('span', { class: 'ranks-gain__name' }, g.name),
      ui.h('span', { class: 'ranks-gain__score' }, first ? `First score ${g.score}` : `${g.previousScore} → ${g.score} (+${g.score - g.previousScore})`),
      g.tier !== g.previousTier
        ? first ? ui.h('span', { class: ['ranks-ex__tier', `ranks-tier--${g.tier}`] }, tierLabel(g.tier)) : tierPath(ui, g.previousTier, g.tier)
        : null));
  })));
}
