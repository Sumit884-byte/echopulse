// Run: node tests/yin.test.js — verifies YIN accuracy (cents) and octave robustness on synthetic voices.
const P = require('./js/yin.js');
const SR = [44100, 48000];
let fail = 0, worst = 0;
function synth(f, sr, n, harmonics) {
  const b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    harmonics.forEach((a, h) => { s += a * Math.sin(2 * Math.PI * f * (h + 1) * i / sr + h); });
    b[i] = s * 0.3 + (Math.random() - 0.5) * 0.01;
  }
  return b;
}
const voices = {
  sine: [1],
  // weak fundamental, strong 2nd harmonic: classic octave-error trap
  breathy: [0.4, 1.0, 0.5, 0.25],
  bright: [1, 0.8, 0.6, 0.5, 0.4, 0.3],
};
for (const sr of SR) for (const [vn, h] of Object.entries(voices)) {
  for (let midi = 36; midi <= 95; midi += 1) {
    const f = P.midiToFreq(midi + 0.13, 440); // off-grid by 13 cents
    const r = P.yin(synth(f, sr, 2048, h), sr);
    const err = r.freq > 0 ? 1200 * Math.log2(r.freq / f) : Infinity;
    worst = Math.max(worst, Math.abs(err));
    if (!(Math.abs(err) <= 2)) { fail++; if (fail < 15) console.log(`FAIL sr=${sr} ${vn} ${P.noteName(midi)} f=${f.toFixed(2)} got=${r.freq.toFixed(2)} err=${err.toFixed(1)}c`); }
  }
}
// Silence / noise should be unpitched
const noise = new Float32Array(2048).map(() => Math.random() - 0.5);
const nr = P.yin(noise, 48000);
if (nr.freq !== -1) { fail++; console.log('FAIL noise detected as pitch', nr.freq); }
// Smoother: smooth mode resets on >150c leap
const sm = new P.PitchSmoother('smooth');
for (let i = 0; i < 8; i++) sm.push(60);
const leap = sm.push(62);
if (Math.abs(leap - 62) > 1e-9) { fail++; console.log('FAIL smooth leap reset', leap); }
const nm = new P.PitchSmoother('normal'); nm.push(60); nm.push(60);
if (Math.abs(nm.push(61) - (60 * 1 + 60 * 2 + 61 * 3) / 6) > 1e-9) { fail++; console.log('FAIL normal weights'); }
// Conversions
if (P.describe(P.freqToMidi(440, 440)).label !== 'A4') { fail++; console.log('FAIL A4'); }
if (Math.abs(P.describe(P.freqToMidi(432, 432)).cents) > 1e-9) { fail++; console.log('FAIL A4=432'); }
if (Math.round(P.centsToTarget(72.1, 60, true)) !== 10) { fail++; console.log('FAIL any-octave'); }
if (P.percentile([1,2,3,4,5,6,7,8,9,10], 90) !== 9) { fail++; console.log('FAIL p90'); }
console.log(`worst error over C2–B6: ${worst.toFixed(3)} cents`);
console.log(fail ? `${fail} FAILURES` : 'ALL PASS');
process.exit(fail ? 1 : 0);
