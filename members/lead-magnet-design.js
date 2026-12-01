'use strict';

// Visual adaptation of the historical product. Its business script stays intact.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const FONT = '<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">';
const HEAD = `<!-- spherier-appearance:start -->
<link href="/spherier-design.css" rel="stylesheet">
<link href="/lead-magnet-menu.css" rel="stylesheet">
<link href="/lead-magnet.css" rel="stylesheet">
<script src="/lead-magnet-appearance.js"></script>
<script src="/spherier-constellation.js"></script>
<script src="/lead-magnet-accessibility.js"></script>
<!-- spherier-appearance:end -->`;

function applyDesign(html) {
  if (html.includes('spherier-appearance:start')) throw Error('Habillage déjà installé');
  const fonts = html.match(/<link href="https:\/\/fonts\.googleapis\.com\/css2[^\n]+>/g);
  if (fonts?.length !== 1 || !html.includes('</head>')) throw Error('Structure historique à vérifier');
  return html.replace(fonts[0], FONT).replace('</head>', HEAD + '\n</head>');
}

function assets() {
  // Reuse the approved appearance control, excluding the members navigation.
  // Fail explicitly if its structure changes rather than shipping unwanted actions.
  let menu = read('public/spherier-menu.js');
  const removals = [
    /<nav class="app-navigation"[\s\S]*?<\/nav>/g,
    /    toolbar\.querySelectorAll\('\[data-destination\]'\)[\s\S]*?    home\.append\(toolbar\);/g,
    /^    toolbar\.querySelector\('\[data-open-lexique\]'\).*\n/gm,
  ];
  removals.forEach((pattern, i) => {
    if ([...menu.matchAll(pattern)].length !== 1) throw Error('Menu d’affichage à vérifier');
    menu = menu.replace(pattern, i === 1 ? '    home.append(toolbar);' : '');
  });
  const css = read('public/spherier-menu.css');
  const marker = '/* Shared navigation.';
  if (!css.includes(marker)) throw Error('Styles du menu à vérifier');
  return {
    'spherier-design.css': read('public/spherier-design.css'),
    'spherier-constellation.js': read('public/spherier-constellation.js'),
    'lead-magnet-menu.css': css.slice(0, css.indexOf(marker)),
    'lead-magnet-appearance.js': menu,
    'lead-magnet-accessibility.js': read('members/browser/lead-magnet-accessibility.js'),
    'lead-magnet.css': read('members/browser/lead-magnet.css'),
  };
}

module.exports = { applyDesign, assets, FONT, HEAD };
