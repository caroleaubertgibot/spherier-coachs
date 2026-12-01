'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { assets } = require('../members/lead-magnet-design');

// WebKit can deliver DOMContentLoaded for a document being replaced by the
// member redirect, after its body is no longer available. Exercise both the
// members menu and the actual generated lead-magnet appearance script.
for (const [name, code] of Object.entries({
  members: fs.readFileSync(path.join(__dirname, '../public/spherier-menu.js'), 'utf8'),
  legacy: assets()['lead-magnet-appearance.js'],
})) {
  const listeners = new Map();
  const document = {
    documentElement: { dataset: {} }, body: null,
    addEventListener(event, callback) { listeners.set(event, callback); },
    createElement() { return { querySelectorAll: () => [], append() {} }; },
  };
  vm.runInNewContext(code, { document, window: {} }, { filename: name + '-menu.js' });
  assert.equal(typeof listeners.get('DOMContentLoaded'), 'function');
  assert.doesNotThrow(() => listeners.get('DOMContentLoaded')(), name + ': a replaced document must not initialize its menu');
}
console.log('Menu : document remplacé pendant la redirection, initialisation abandonnée sans erreur pour membres et lead magnet : OK');
