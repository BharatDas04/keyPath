// node test/sheetimport.test.mjs test/sheet-waltz.musicxml [omr-output.musicxml ...]  (needs @xmldom/xmldom; set XMLDOM_FROM=<dir with node_modules>/)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { songFromMusicXML, songFromMIDI } from '../js/sheetimport.js';
const require = createRequire(process.env.XMLDOM_FROM || import.meta.url);
const { DOMParser } = require('@xmldom/xmldom');

const load = (f) => songFromMusicXML(new DOMParser().parseFromString(readFileSync(f, 'utf8'), 'application/xml'));
const flat = (song) => song.sheet.piano.flatMap((g) => g.midi.map((m) => `${g.hand} ${m} @${g.start} /${g.dur}`));

const [truthF, ...guesses] = process.argv.slice(2);
const truth = load(truthF);
const T = flat(truth);
console.log(`${truthF}: ${T.length} notes, ${truth.sheet.beatsPerBar} beats/bar, key ${truth.sheet.key.tonic} ${truth.sheet.key.mode}, chords ${truth.sheet.chords.length}`);
for (const g of guesses) {
  const G = flat(load(g));
  const pool = [...G]; let hit = 0, pitchTime = 0;
  for (const t of T) { const i = pool.indexOf(t); if (i >= 0) { hit++; pool.splice(i, 1); } }
  const strip = (x) => x.replace(/ \/.*/, '');
  const pool2 = G.map(strip); for (const t of T.map(strip)) { const i = pool2.indexOf(t); if (i >= 0) { pitchTime++; pool2.splice(i, 1); } }
  console.log(`${g}: ${G.length} notes; exact ${(100 * hit / T.length).toFixed(0)}%, pitch+time ${(100 * pitchTime / T.length).toFixed(0)}%, extra ${G.length - pitchTime}`);
}
