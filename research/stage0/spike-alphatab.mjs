import * as alphaTab from '@coderline/alphatab';
import fs from 'node:fs';
const settings = new alphaTab.Settings();
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(fs.readFileSync(process.argv[2])), settings);
console.log('title', score.title, 'tracks', score.tracks.map(t=>t.name).join(','), 'bars', score.masterBars.length, 'tempo', score.tempo);
for (const t of score.tracks) {
  const beats=[]; for (const b of t.staves[0].bars) for (const v of b.voices) for (const beat of v.beats) beats.push((beat.isRest?'r':beat.notes.map(n=>n.realValue).join('/'))+(beat.lyrics?'['+beat.lyrics.join('|')+']':''));
  console.log(t.name, beats.join(' '));
}
// MIDI generation (playback timeline)
const midi = new alphaTab.midi.MidiFile();
const gen = new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi));
gen.generate();
console.log('midi events', midi.events.length, 'tick lookup masterbars', gen.tickLookup.masterBars.length);
console.log('tempo automations per bar', score.masterBars.map(m => (m.tempoAutomations||[]).map(a=>a.value).join('/') || '-').join(' '));
