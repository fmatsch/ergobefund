const test = require('node:test');
const assert = require('node:assert/strict');
const { autoGradeAll, comparisonText, generate, makeCtx, findings, formatMeasure } = require('../src/shared/report');
const { SETTINGS, NORMS } = require('../src/shared/defaults');
const Schema = require('../src/shared/schema');
const Calc = require('../src/shared/calc');

const blocks = (text) => text.split('\n\n');
const measures = { gewicht: 80, maxWatt: 150, dauer: 10, hfRuhe: 72, hfMax: 158, hfErh1: 130, rrSysRuhe: 130, rrDiaRuhe: 80, rrSysMax: 190, rrDiaMax: 90 };
const ctx = { age: 60, hfBase: 220 };

test('Alter in vollen Jahren am Untersuchungstag', () => {
  assert.equal(Calc.ageYears('1966-10-11', '2026-10-10'), 59);
  assert.equal(Calc.ageYears('1966-10-10', '2026-10-10'), 60);
  assert.equal(Calc.ageYears('', '2026-10-10'), undefined);
});

test('Abgeleitete Werte: Soll-HF, Prozent, Chronotropie-Index, Erholung, Blutdruck, MET', () => {
  const v = Calc.compute(measures, {}, ctx);
  assert.equal(v.hfSoll, 160);
  assert.equal(Math.round(v.hfProzent), 99);
  assert.equal(Math.round(v.chronoIndex), 98); // (158-72)/(160-72)
  assert.equal(v.hfErholung, 28);
  assert.equal(v.rrAnstieg, 60);
  assert.equal(v.rpp, 158 * 190);
  assert.equal(v.wattKg.toFixed(2), '1.88');
  assert.equal(v.mets.toFixed(1), '7.8'); // (10,8 × 1,875 + 7) / 3,5
  // Ohne Alter keine Soll-HF; hfBase 200 verändert die Formel
  assert.equal(Calc.compute(measures, {}, {}).hfSoll, undefined);
  assert.equal(Calc.compute(measures, {}, { age: 60, hfBase: 200 }).hfSoll, 140);
});

test('Automatische Bewertung: Ausbelastung, Herzfrequenz, Blutdruck', () => {
  const v = Calc.compute(measures, {}, ctx);
  const a = autoGradeAll(NORMS, v, 'm');
  assert.equal(a.ausbelastung, 'ausbelastet');
  assert.equal(a.hfReaktion, 'adäquat');
  assert.equal(a.hfErholungBefund, 'regelrecht');
  assert.equal(a.rrRuheBefund, 'hochnormal');
  assert.equal(a.rrBelastungBefund, 'adäquat');
  assert.equal(a.leistung, 'altersentsprechend');

  const low = autoGradeAll(NORMS, Calc.compute({ ...measures, hfMax: 120, hfErh1: 112, rrSysMax: 215, maxWatt: 50 }, {}, ctx), 'm');
  assert.equal(low.ausbelastung, 'submaximal');
  assert.equal(low.hfReaktion, 'vermindert');
  assert.equal(low.hfErholungBefund, 'verzögert');
  assert.equal(low.rrBelastungBefund, 'überschießend');
  assert.equal(low.leistung, 'deutlich eingeschränkt');

  // Geschlechtsspezifische Blutdruckschwelle: 200 mmHg ist bei Frauen überschießend, bei Männern nicht
  const rr = Calc.compute({ ...measures, rrSysMax: 200 }, {}, ctx);
  assert.equal(autoGradeAll(NORMS, rr, 'm').rrBelastungBefund, 'adäquat');
  assert.equal(autoGradeAll(NORMS, rr, 'w').rrBelastungBefund, 'überschießend');
  assert.equal(autoGradeAll(NORMS, Calc.compute({ ...measures, rrSysMax: 125 }, {}, ctx), 'm').rrBelastungBefund, 'flacher Anstieg');
  assert.equal(autoGradeAll(NORMS, Calc.compute({ ...measures, rrSysMax: 115 }, {}, ctx), 'm').rrBelastungBefund, 'Blutdruckabfall');
  assert.equal(autoGradeAll(NORMS, Calc.compute({ rrSysRuhe: 95, rrDiaRuhe: 60 }, {}, ctx), 'm').rrRuheBefund, 'Hypotonie');
  assert.equal(autoGradeAll(NORMS, Calc.compute({ rrSysRuhe: 150, rrDiaRuhe: 105 }, {}, ctx), 'm').rrRuheBefund, 'Hypertonie Grad 2');
  assert.equal(autoGradeAll(NORMS, {}, 'm').ausbelastung, undefined);
});

test('Blutdruck und Herzfrequenz werden zusammengesetzt formatiert', () => {
  assert.equal(formatMeasure('rrRuhe', measures), 'RR 130/80 mmHg');
  assert.equal(formatMeasure('rrMax', { rrSysMax: 190 }), '');
  assert.equal(formatMeasure('hfMax', measures), 'maximal 158/min');
});

test('Befundtext, Beurteilung und Diagnosen einer unauffälligen Ergometrie', () => {
  const values = Calc.compute(measures, {}, ctx);
  const assess = {
    protokoll: 'Fahrrad 25 W/2 min', medikation: ['Betablocker'], ausbelastung: 'ausbelastet', abbruch: ['Erschöpfung', 'Zielfrequenz'],
    hfReaktion: 'adäquat', rrRuheBefund: 'hochnormal', rrBelastungBefund: 'adäquat', beschwerden: ['keine'],
    ruheEkg: ['unauffällig'], stStrecke: 'unauffällig', rhythmus: ['keine'], gesamt: 'unauffällig', empfehlung: ['Kontrolle 12 Monate'],
  };
  const text = generate({ values, assess, settings: SETTINGS, sex: 'm' });
  assert.match(text, /Untersuchung unter laufender Betablockertherapie\./);
  assert.match(text, /Belastung: Ausbelastung erreicht \(bis 150 W, Dauer 10 min, Soll-HF 99 %\)\./);
  assert.match(text, /Abbruchgrund: Zielfrequenz erreicht und muskuläre Erschöpfung\./);
  assert.match(text, /Herzfrequenz: Adäquater Herzfrequenzanstieg \(Ruhe 72\/min, maximal 158\/min\)\./);
  assert.match(text, /Blutdruck: Hochnormaler Ruheblutdruck \(RR 130\/80 mmHg\)\. Adäquates Blutdruckverhalten unter Belastung \(max\. RR 190\/90 mmHg\)\./);
  assert.match(text, /Beurteilung: Klinisch und elektrokardiographisch unauffällige Ergometrie/);
  assert.equal(blocks(text).at(-1), 'Empfehlung: ergometrische Kontrolle in 12 Monaten.');
  assert.match(text, /Diagnosen: Ergometrie ohne Hinweis auf Belastungsischämie\./);
});

test('Auffälliger Befund: ST-Senkung mit Ableitungen, Angina pectoris, Rhythmus', () => {
  const assess = {
    stStrecke: 'ST-Senkung', stAbleitung: ['V4', 'V5', 'V6'], beschwerden: ['Angina pectoris'], rhythmus: ['gehäufte VES'], gesamt: 'ischämieverdächtig',
    hfReaktion: 'adäquat',
  };
  const text = generate({ values: { stSenkung: 2 }, assess, settings: SETTINGS });
  assert.match(text, /EKG: Signifikante horizontale bzw\. deszendierende ST-Streckensenkung unter Belastung in den Ableitungen V4, V5 und V6 \(max\. 2,0 mm\)\./);
  assert.match(text, /Symptomatik: Typische Angina pectoris unter Belastung\./);
  assert.match(text, /Beurteilung: Elektrokardiographisch ischämieverdächtige Ergometrie, weitere Abklärung empfohlen\./);
  assert.match(text, /Diagnosen: Belastungsangina\. Signifikante ST-Streckensenkung unter Belastung\. Gehäufte ventrikuläre Extrasystolen unter Belastung\. Ischämieverdächtige Ergometrie\./);
  assert.doesNotMatch(text, /Zusammenfassung/);
  // Ableitungen erscheinen nur bei ST-Veränderung
  const none = generate({ values: {}, assess: { stStrecke: 'unauffällig', stAbleitung: ['V4'] }, settings: SETTINGS });
  assert.doesNotMatch(none, /V4/);
});

test('EKG als „nicht einsehbar“ und ohne Auswahl keine Beurteilung', () => {
  const text = generate({ values: {}, assess: { ekgSicht: 'eingeschränkt beurteilbar' }, settings: SETTINGS });
  assert.match(text, /EKG: EKG eingeschränkt beurteilbar\./);
  assert.equal(generate({ values: {}, assess: {}, settings: SETTINGS }), '');
  // Nur Normalbefunde ohne Gesamtbeurteilung erzeugen keine erfundene Beurteilung
  const normalOnly = generate({ values: {}, assess: { stStrecke: 'unauffällig' }, settings: SETTINGS });
  assert.doesNotMatch(normalOnly, /Beurteilung|Diagnosen/);
});

test('Verlaufsvergleich: Leistung, Blutdruck und Diagnosen', () => {
  const c = makeCtx({ settings: SETTINGS });
  const text = comparisonText(
    { values: { maxWatt: 150, rrSysMax: 190 }, assess: { gesamt: 'unauffällig' } },
    { datum: '2025-03-12', values: { maxWatt: 125, rrSysMax: 190 }, assess: { gesamt: 'ischämieverdächtig' } },
    c,
  );
  assert.equal(text, 'Im Vergleich zur Voruntersuchung vom 12.03.2025: Maximale Leistung 150 W (zuvor 125 W); neu: Ergometrie ohne Hinweis auf Belastungsischämie; nicht mehr beschrieben: Ischämieverdächtige Ergometrie.');
});

test('„Alles normal“ ergänzt nur leere Felder, Gesamtbeurteilung bleibt dem Arzt', () => {
  const byId = Object.fromEntries(Schema.allFields().map((f) => [f.id, f]));
  assert.equal(Schema.normalValue(byId.hfReaktion, undefined), 'adäquat');
  assert.equal(Schema.normalValue(byId.hfReaktion, 'vermindert'), undefined);
  assert.deepEqual(Schema.normalValue(byId.rhythmus, []), ['keine']);
  assert.equal(Schema.normalValue(byId.gesamt, undefined), undefined);
  assert.equal(findings(makeCtx({ assess: { protokoll: 'Laufband' }, settings: SETTINGS })).assessed, 0);
});
