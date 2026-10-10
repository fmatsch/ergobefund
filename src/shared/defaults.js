// Standard-Einstellungen: Normwerte (Grenzwerte), Textbausteine, Vorlagen.
// Alles hier ist in der App unter "Einstellungen" editierbar.
//
// WICHTIG: Die Grenzwerte sind gebräuchliche Richtwerte der Ergometrie und größtenteils
// Vorschläge (siehe `note`). Sie hängen von Körperbau, Alter und Vorgeschichte ab und müssen
// vom verantwortlichen Arzt geprüft werden.
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const m = factory(isNode ? require('./schema') : root.ErgSchema);
  if (isNode) module.exports = m;
  else root.ErgDefaults = m;
})(typeof self !== 'undefined' ? self : this, function (Schema) {
  // Normwert-Regeln je Beurteilungsfeld.
  // mode: 'first' = erste Regel mit vorhandenem Messwert gilt; 'max' = schwerster Befund aller Regeln (Reihenfolge der Auswahlen).
  // rule.dir: 'high' = gilt ab Wert >= at; 'low' = gilt ab Wert <= at.
  // rule.levels: aufsteigend nach Schweregrad; bei sex:true getrennt {m: [...], w: [...]}.
  // base: Wert, wenn ein Messwert vorliegt, aber keine Stufe erreicht ist.
  const NORMS = {
    ausbelastung: {
      base: 'submaximal', mode: 'first', note: 'Vorschlag: Ausbelastung ab 85 % der Soll-Herzfrequenz (Soll-HF = Formelwert minus Alter, Formel unter „Allgemein“). Unter frequenzsenkender Medikation bitte manuell bewerten.',
      rules: [{ measure: 'hfProzent', dir: 'high', levels: [{ at: 85, value: 'ausbelastet' }] }],
    },
    leistung: {
      base: 'altersentsprechend', mode: 'max', note: 'Vorschlag, altersunabhängig: geschätzte Belastbarkeit in MET (Fahrrad: (10,8 × W/kg + 7) / 3,5). Bei sehr jungen oder älteren Patienten bitte manuell bewerten.',
      rules: [
        { measure: 'mets', dir: 'high', levels: [{ at: 10, value: 'gut' }] },
        { measure: 'mets', dir: 'low', levels: [{ at: 7, value: 'eingeschränkt' }, { at: 5, value: 'deutlich eingeschränkt' }] },
      ],
    },
    hfReaktion: {
      base: 'adäquat', mode: 'max', note: 'Vorschlag: Chronotropie-Index (Anstieg im Verhältnis zur Herzfrequenzreserve) unter 80 % = vermindert; Maximalfrequenz über 105 % der Soll-HF = überschießend. Unter Betablockern ist ein verminderter Anstieg zu erwarten.',
      rules: [
        { measure: 'chronoIndex', dir: 'low', levels: [{ at: 79, value: 'vermindert' }] },
        { measure: 'hfProzent', dir: 'high', levels: [{ at: 106, value: 'überschießend' }] },
      ],
    },
    hfErholungBefund: {
      base: 'regelrecht', mode: 'first', note: 'Vorschlag: Abfall der Herzfrequenz in der ersten Erholungsminute von höchstens 12/min gilt als verzögert (nur bei aktiver Erholung aussagekräftig).',
      rules: [{ measure: 'hfErholung', dir: 'low', levels: [{ at: 12, value: 'verzögert' }] }],
    },
    rrRuheBefund: {
      base: 'normoton', mode: 'max', note: 'Vorschlag nach ESC-Kategorien: hochnormal ab 130/85, Grad 1 ab 140/90, Grad 2 ab 160/100, Grad 3 ab 180/110 mmHg; niedrig unter 100 mmHg systolisch. Der höhere Wert von systolisch und diastolisch gilt.',
      rules: [
        { measure: 'rrSysRuhe', dir: 'high', levels: [{ at: 130, value: 'hochnormal' }, { at: 140, value: 'Hypertonie Grad 1' }, { at: 160, value: 'Hypertonie Grad 2' }, { at: 180, value: 'Hypertonie Grad 3' }] },
        { measure: 'rrDiaRuhe', dir: 'high', levels: [{ at: 85, value: 'hochnormal' }, { at: 90, value: 'Hypertonie Grad 1' }, { at: 100, value: 'Hypertonie Grad 2' }, { at: 110, value: 'Hypertonie Grad 3' }] },
        { measure: 'rrSysRuhe', dir: 'low', levels: [{ at: 99, value: 'Hypotonie' }] },
      ],
    },
    rrBelastungBefund: {
      base: 'adäquat', mode: 'max', note: 'Vorschlag: überschießend ab systolisch 210 mmHg (Männer) bzw. 190 mmHg (Frauen) oder diastolisch 120 mmHg; unzureichender Anstieg bei höchstens 20 mmHg; Abfall bei mindestens 10 mmHg unter dem Ruhewert. Für die Geschlechter-Schwelle muss das Geschlecht angegeben sein.',
      rules: [
        { measure: 'rrSysMax', dir: 'high', sex: true, levels: { m: [{ at: 210, value: 'überschießend' }], w: [{ at: 190, value: 'überschießend' }] } },
        { measure: 'rrDiaMax', dir: 'high', levels: [{ at: 120, value: 'überschießend' }] },
        { measure: 'rrAnstieg', dir: 'low', levels: [{ at: 20, value: 'flacher Anstieg' }, { at: -10, value: 'Blutdruckabfall' }] },
      ],
    },
  };

  // Felder, die nur als Einschub in andere Bausteine eingesetzt werden
  const FRAGMENT_FIELDS = Schema.allFields().filter((f) => f.fragment).map((f) => f.id);

  // Schnellvorlagen: setzen Beurteilungen mit einem Klick (automatische Bewertung hat weiterhin Vorrang)
  const PRESETS = [
    {
      id: 'v-unauffaellig', name: 'Unauffällige Ergometrie',
      assess: {
        hfReaktion: 'adäquat', hfErholungBefund: 'regelrecht', rrRuheBefund: 'normoton', rrBelastungBefund: 'adäquat',
        beschwerden: ['keine'], ruheEkg: ['unauffällig'], stStrecke: 'unauffällig', rhythmus: ['keine'], gesamt: 'unauffällig',
      },
    },
    {
      id: 'v-hypertensiv', name: 'Hypertensive Belastungsreaktion',
      assess: {
        rrBelastungBefund: 'überschießend', beschwerden: ['keine'], ruheEkg: ['unauffällig'], stStrecke: 'unauffällig',
        rhythmus: ['keine'], gesamt: 'unauffällig', empfehlung: ['Langzeit-Blutdruck'],
      },
    },
    {
      id: 'v-ischaemie', name: 'Ischämieverdächtig (ST-Senkung)',
      assess: { stStrecke: 'ST-Senkung', gesamt: 'ischämieverdächtig', empfehlung: ['Stressecho', 'Koronar-CT'] },
    },
  ];

  // Einstellungen, die bei Mehrplatzbetrieb im gemeinsamen Profil liegen (alle anderen bleiben lokal)
  const SHARED_KEYS = ['calc', 'befundText', 'measuresMode', 'sectionHeadings', 'autoGrade', 'modules', 'practice', 'summary', 'diagnoses', 'comparison', 'norms', 'templates', 'diagTemplates', 'presets'];

  const SETTINGS = {
    version: 1,
    befundText: true,         // organweiser Befundtext
    measuresMode: 'text',     // 'text' = in Klammern im Text | 'liste' = Liste am Beginn | 'keine'
    sectionHeadings: true,
    autoGrade: true,
    modules: {},              // standardmäßig eingeblendete Zusatzmodule (Ergometrie: keine)
    calc: { hfBase: 220 },    // Soll-Herzfrequenz = hfBase − Alter
    summary: {
      enabled: false,           // Ergometrie: Die Gesamtbeurteilung steht im Befund, die Diagnosen darunter
      title: 'Zusammenfassung',
      restText: '',
      normalText: '',
    },
    diagnoses: { enabled: true, title: 'Diagnosen', asList: false },
    comparison: { enabled: true, inReport: true },
    practice: { name: '', address: '', footer: '' },
    archiveDir: '',           // leer = Standardordner im Benutzerverzeichnis der App
    profile: { path: '' },    // gemeinsames Profil für mehrere Arbeitsplätze (JSON-Datei)
    // Anbindung an die Praxissoftware (z. B. EOSWIN) über GDT 2.1
    gdt: {
      enabled: false,
      pvsName: 'EOSWIN',
      dir: '',                // Austauschordner, muss in der Praxissoftware identisch eingetragen sein
      ownId: 'ERGOBEF',       // 8316 GDT-ID dieses Programms (max. 8 Zeichen)
      pvsId: 'EOSWIN',        // 8315 GDT-ID der Praxissoftware (max. 8 Zeichen)
      ownShort: 'ERGO',       // Dateikürzel dieses Programms (max. 4 Zeichen)
      pvsShort: 'EOSW',       // Dateikürzel der Praxissoftware (max. 4 Zeichen)
      fileMode: 'fixed',      // 'fixed' = .GDT | 'counter' = .001, .002, ...
      charset: 'auto',        // 'auto' = wie Anfrage | '1' 7 Bit | '2' CP437 | '3' CP1252
      testType: 'ERGO00',     // 8402 Untersuchungsart
      textField: '6228',      // '6228' Ergebnistext formatiert | '6220' Befund
      lineWidth: 60,
      sendMeasures: false,    // Messwerte zusätzlich einzeln (8410/8420/8421)
      attachPdf: false,       // PDF ablegen und per 6305 verweisen
      pdfDir: '',             // leer = Austauschordner
      autoSave: true,         // nach dem Senden im Archiv speichern
      minimizeAfterSend: false,
      pickupWarnSeconds: 120, // Ampel gelb, wenn ein gesendeter Befund so lange nicht abgeholt wurde
    },
    norms: NORMS,
    templates: Schema.TEXTS,
    diagTemplates: Schema.DIAGNOSES,
    presets: PRESETS,
  };

  return { NORMS, FRAGMENT_FIELDS, PRESETS, SHARED_KEYS, SETTINGS };
});
