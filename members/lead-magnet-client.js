'use strict';

// Compose the reviewed historical-client adaptations in one place. Neither
// member-only navigation nor member data models are added to this product.
const reliability = require('./lead-magnet-reliability');
const scores = require('./lead-magnet-scores');
const priorities = require('./lead-magnet-priorities');

function applyClient(html, baseline) {
  return priorities.applyHtml(scores.applyScores(reliability.applyReliability(html, baseline), baseline), baseline);
}
function restoreBaseline(html, baseline) {
  return reliability.restoreBaseline(scores.restoreScores(priorities.restoreHtml(html, baseline), baseline), baseline);
}
module.exports = {applyClient, restoreBaseline, assets: reliability.assets};
