// Formular-Definition: Organe, Messwerte, Auswahlmöglichkeiten und Standard-Textbausteine.
// Wird im Renderer (als Global `ErgSchema`) und in Node (require) verwendet.
//
// Jede Auswahl ist [Bezeichnung, Befundtext, Diagnose]:
// - Befundtext: Satz im organweisen Befund (leer = entfällt)
// - Diagnose: Kurzform für Zusammenfassung und Diagnosen (leer = unauffällig, erscheint dort nicht)
// Platzhalter: {m} Messwerte des Feldes | {m:ID} ein bestimmter Messwert | {seite} rechts/links/beidseits |
//   {Einzahl|Mehrzahl} je nachdem, ob eine Seite oder beide betroffen sind | {feld:ID} Einschub eines anderen Feldes
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.ErgSchema = m;
})(typeof self !== 'undefined' ? self : this, function () {
  // Seitenangaben: 'r' rechts, 'l' links, 'b' beidseits (wird von der Ergometrie nicht benötigt, aber vom Gerüst erwartet)
  const SIDE_LABEL = { r: 'rechts', l: 'links', b: 'beidseits' };

  // Zusatzmodule, die pro Befund ein- und ausgeblendet werden können (Ergometrie: keine)
  const MODULES = [];

  // Messwerte. section: Karte | derived: berechnet (siehe calc.js)
  // abbr: Kürzel im Befundtext ('' = nur Zahl) | text: Bezeichnung in Messwertliste und Verlaufsvergleich
  const MEASURES = [
    { id: 'gewicht', section: 'belastung', label: 'Gewicht', abbr: '', text: 'Körpergewicht', unit: 'kg', dec: 0 },
    { id: 'maxWatt', section: 'belastung', label: 'Max. Leistung', abbr: 'bis', text: 'Maximale Leistung', unit: 'W', dec: 0 },
    { id: 'dauer', section: 'belastung', label: 'Belastungsdauer', abbr: 'Dauer', text: 'Belastungsdauer', unit: 'min', dec: 0 },
    { id: 'wattKg', section: 'belastung', label: 'Leistung/kg', abbr: '', text: 'Leistung pro kg', unit: 'W/kg', dec: 1, derived: true },
    { id: 'mets', section: 'belastung', label: 'Geschätzt (MET)', abbr: 'ca.', text: 'Geschätzte Belastbarkeit', unit: 'MET', dec: 1, derived: true },
    { id: 'hfRuhe', section: 'herzfrequenz', label: 'HF Ruhe', abbr: 'Ruhe', text: 'Ruheherzfrequenz', unit: '/min', dec: 0 },
    { id: 'hfMax', section: 'herzfrequenz', label: 'HF maximal', abbr: 'maximal', text: 'Maximale Herzfrequenz', unit: '/min', dec: 0 },
    { id: 'hfErh1', section: 'herzfrequenz', label: 'HF nach 1 min Erholung', abbr: '', text: 'Herzfrequenz nach 1 min Erholung', unit: '/min', dec: 0 },
    { id: 'hfSoll', section: 'herzfrequenz', label: 'Soll-HF', abbr: 'Soll-HF', text: 'Soll-Herzfrequenz', unit: '/min', dec: 0, derived: true },
    { id: 'hfProzent', section: 'herzfrequenz', label: '% der Soll-HF', abbr: 'Soll-HF', text: 'Anteil der Soll-Herzfrequenz', unit: '%', dec: 0, derived: true },
    { id: 'chronoIndex', section: 'herzfrequenz', label: 'Chronotropie-Index', abbr: 'Chronotropie-Index', text: 'Chronotropie-Index', unit: '%', dec: 0, derived: true },
    { id: 'hfErholung', section: 'herzfrequenz', label: 'HF-Abfall 1 min', abbr: '1-min-Abfall', text: 'Herzfrequenzabfall in der 1. Erholungsminute', unit: '/min', dec: 0, derived: true },
    { id: 'rrSysRuhe', section: 'blutdruck', label: 'RR Ruhe syst.', abbr: 'RR syst.', text: 'Ruheblutdruck systolisch', unit: 'mmHg', dec: 0 },
    { id: 'rrDiaRuhe', section: 'blutdruck', label: 'RR Ruhe diast.', abbr: 'RR diast.', text: 'Ruheblutdruck diastolisch', unit: 'mmHg', dec: 0 },
    { id: 'rrSysMax', section: 'blutdruck', label: 'RR max. syst.', abbr: 'RR syst.', text: 'Maximaler Blutdruck systolisch', unit: 'mmHg', dec: 0 },
    { id: 'rrDiaMax', section: 'blutdruck', label: 'RR max. diast.', abbr: 'RR diast.', text: 'Maximaler Blutdruck diastolisch', unit: 'mmHg', dec: 0 },
    { id: 'rrAnstieg', section: 'blutdruck', label: 'Syst. Anstieg', abbr: 'Anstieg', text: 'Systolischer Blutdruckanstieg', unit: 'mmHg', dec: 0, derived: true },
    { id: 'rpp', section: 'blutdruck', label: 'Doppelprodukt', abbr: 'Doppelprodukt', text: 'Doppelprodukt (HF × syst. RR)', unit: '', dec: 0, derived: true },
    { id: 'stSenkung', section: 'ekg', label: 'Max. ST-Senkung', abbr: 'max.', text: 'Maximale ST-Streckensenkung', unit: 'mm', dec: 1 },
  ];

  // Zusammengesetzte Anzeige zweier Messwerte (z. B. Blutdruck 130/80 mmHg). Nur für die Textausgabe, keine Eingabefelder.
  const COMBOS = {
    rrRuhe: { parts: ['rrSysRuhe', 'rrDiaRuhe'], abbr: 'RR', unit: 'mmHg', text: 'Ruheblutdruck' },
    rrMax: { parts: ['rrSysMax', 'rrDiaMax'], abbr: 'max. RR', unit: 'mmHg', text: 'Maximaler Blutdruck' },
  };

  // Messwerte, die der Verlaufsvergleich gegenüberstellt
  const COMPARE_MEASURES = ['maxWatt', 'dauer', 'mets', 'hfRuhe', 'hfMax', 'hfProzent', 'rrSysRuhe', 'rrDiaRuhe', 'rrSysMax', 'rrDiaMax', 'stSenkung'];

  // Felder. type: 'radio' | 'multi' | 'sides' (Links/Beidseits/Rechts je Auswahl) | 'text'
  // single (sides): pro Seite nur eine Auswahl | exclusive: Auswahl hebt alle anderen auf (bzw. wird von ihnen aufgehoben)
  // normal: Auswahl für „Alles normal“ | auto: Normwert-Eintrag (defaults.js NORMS) | measures: Messwerte für {m}
  // showIf: { field, in: [...] } bzw. { field, notIn: [...] } | summary: false = nie in Zusammenfassung/Diagnosen
  // fragment: nur als Einschub {feld:ID} in anderen Bausteinen | wrap/satz: Hülle bzw. Satz für Mehrfachauswahl ({liste})
  // placement: 'end' = als eigener Absatz am Ende des Befunds
  // Abschnitte: heading = Überschrift im Befundtext (sonst title) | sicht = Name für „eingeschränkt beurteilbar“ / „nicht einsehbar“
  const SECTIONS = [
    {
      id: 'allgemein', title: 'Untersuchung', fields: [
        { id: 'protokoll', label: 'Protokoll', type: 'radio', summary: false, opts: [
          ['Fahrrad 25 W/2 min', 'Fahrradergometrie im Sitzen mit Stufenprotokoll (Steigerung um 25 W alle 2 Minuten).', ''],
          ['Fahrrad 25 W/1 min', 'Fahrradergometrie im Sitzen mit Stufenprotokoll (Steigerung um 25 W pro Minute).', ''],
          ['Fahrrad Rampe', 'Fahrradergometrie im Sitzen mit Rampenprotokoll.', ''],
          ['Fahrrad liegend', 'Fahrradergometrie im Liegen.', ''],
          ['Laufband', 'Laufbandergometrie.', ''],
        ] },
        { id: 'medikation', label: 'Frequenzwirksame Medikation', type: 'multi', summary: false, satz: 'Untersuchung unter {liste}.', opts: [
          ['Betablocker', 'laufender Betablockertherapie', ''],
          ['Verapamil/Diltiazem', 'laufender Therapie mit Verapamil bzw. Diltiazem', ''],
          ['Ivabradin', 'laufender Ivabradintherapie', ''],
          ['Digitalis', 'laufender Digitalistherapie', ''],
          ['Antiarrhythmika', 'laufender antiarrhythmischer Therapie', ''],
        ] },
        { id: 'bedingungen', label: 'Einschränkungen', type: 'multi', summary: false, satz: 'Eingeschränkte Untersuchungsbedingungen bei {liste}.', opts: [
          ['orthopädisch', 'orthopädischer Limitation', ''],
          ['Adipositas', 'Adipositas', ''],
          ['eingeschränkte Mitarbeit', 'eingeschränkter Mitarbeit', ''],
          ['Lungenerkrankung', 'chronischer Lungenerkrankung', ''],
        ] },
      ],
    },
    {
      id: 'belastung', title: 'Belastung', fields: [
        { id: 'ausbelastung', label: 'Ausbelastung', type: 'radio', auto: 'ausbelastung', measures: ['maxWatt', 'dauer', 'hfProzent'], opts: [
          ['ausbelastet', 'Ausbelastung erreicht{m}.', ''],
          ['submaximal', 'Submaximale Belastung ohne Erreichen der Zielfrequenz{m}.', 'Submaximale Belastung'],
          ['vorzeitig abgebrochen', 'Vorzeitiger Belastungsabbruch{m}.', 'Vorzeitiger Belastungsabbruch'],
        ] },
        { id: 'abbruch', label: 'Abbruchgrund', type: 'multi', summary: false, satz: 'Abbruchgrund: {liste}.', opts: [
          ['Zielfrequenz', 'Zielfrequenz erreicht', ''],
          ['Erschöpfung', 'muskuläre Erschöpfung', ''],
          ['Dyspnoe', 'Dyspnoe', ''],
          ['Angina pectoris', 'Angina pectoris', ''],
          ['ST-Senkung', 'ST-Streckensenkung', ''],
          ['Rhythmusstörung', 'Rhythmusstörungen', ''],
          ['Blutdruckanstieg', 'überschießender Blutdruckanstieg', ''],
          ['Blutdruckabfall', 'Blutdruckabfall', ''],
          ['Schwindel', 'Schwindel', ''],
          ['Claudicatio', 'Claudicatio', ''],
          ['Patientenwunsch', 'Wunsch des Patienten', ''],
        ] },
        { id: 'leistung', label: 'Leistungsfähigkeit', type: 'radio', auto: 'leistung', measures: ['wattKg', 'mets'], opts: [
          ['altersentsprechend', 'Altersentsprechende körperliche Leistungsfähigkeit{m}.', ''],
          ['gut', 'Gute körperliche Leistungsfähigkeit{m}.', ''],
          ['eingeschränkt', 'Eingeschränkte körperliche Leistungsfähigkeit{m}.', 'Eingeschränkte körperliche Leistungsfähigkeit'],
          ['deutlich eingeschränkt', 'Deutlich eingeschränkte körperliche Leistungsfähigkeit{m}.', 'Deutlich eingeschränkte körperliche Leistungsfähigkeit'],
        ] },
      ],
    },
    {
      id: 'herzfrequenz', title: 'Herzfrequenz', fields: [
        { id: 'hfReaktion', label: 'Anstieg', type: 'radio', normal: 'adäquat', auto: 'hfReaktion', measures: ['hfRuhe', 'hfMax'], opts: [
          ['adäquat', 'Adäquater Herzfrequenzanstieg{m}.', ''],
          ['vermindert', 'Verminderter Herzfrequenzanstieg{m}, vereinbar mit einer chronotropen Inkompetenz.', 'Chronotrope Inkompetenz'],
          ['überschießend', 'Überschießender Herzfrequenzanstieg{m}.', 'Überschießender Herzfrequenzanstieg'],
        ] },
        { id: 'hfErholungBefund', label: 'Erholung', type: 'radio', normal: 'regelrecht', auto: 'hfErholungBefund', measures: ['hfErholung'], opts: [
          ['regelrecht', 'Regelrechte Herzfrequenzerholung{m}.', ''],
          ['verzögert', 'Verzögerte Herzfrequenzerholung{m}.', 'Verzögerte Herzfrequenzerholung'],
        ] },
      ],
    },
    {
      id: 'blutdruck', title: 'Blutdruck', fields: [
        { id: 'rrRuheBefund', label: 'Ruhe', type: 'radio', normal: 'normoton', auto: 'rrRuheBefund', measures: ['rrRuhe'], opts: [
          ['normoton', 'Normotoner Ruheblutdruck{m}.', ''],
          ['hochnormal', 'Hochnormaler Ruheblutdruck{m}.', ''],
          ['Hypertonie Grad 1', 'Erhöhter Ruheblutdruck{m}.', 'Erhöhter Ruheblutdruck (Grad 1)'],
          ['Hypertonie Grad 2', 'Deutlich erhöhter Ruheblutdruck{m}.', 'Erhöhter Ruheblutdruck (Grad 2)'],
          ['Hypertonie Grad 3', 'Stark erhöhter Ruheblutdruck{m}.', 'Erhöhter Ruheblutdruck (Grad 3)'],
          ['Hypotonie', 'Niedriger Ruheblutdruck{m}.', 'Niedriger Ruheblutdruck'],
        ] },
        { id: 'rrBelastungBefund', label: 'Belastung', type: 'radio', normal: 'adäquat', auto: 'rrBelastungBefund', measures: ['rrMax'], opts: [
          ['adäquat', 'Adäquates Blutdruckverhalten unter Belastung{m}.', ''],
          ['flacher Anstieg', 'Unzureichender Blutdruckanstieg unter Belastung{m}.', 'Unzureichender Blutdruckanstieg unter Belastung'],
          ['überschießend', 'Überschießender Blutdruckanstieg unter Belastung{m}.', 'Hypertensive Blutdruckreaktion unter Belastung'],
          ['Blutdruckabfall', 'Blutdruckabfall unter Belastung{m}.', 'Blutdruckabfall unter Belastung'],
        ] },
      ],
    },
    {
      id: 'symptome', title: 'Symptome', heading: 'Symptomatik', fields: [
        { id: 'beschwerden', label: 'Beschwerden', type: 'multi', normal: 'keine', exclusive: ['keine'], opts: [
          ['keine', 'Keine Beschwerden unter Belastung.', ''],
          ['Angina pectoris', 'Typische Angina pectoris unter Belastung.', 'Belastungsangina'],
          ['atypische Thoraxschmerzen', 'Atypische Thoraxschmerzen unter Belastung.', 'Atypische Thoraxschmerzen unter Belastung'],
          ['Dyspnoe', 'Belastungsdyspnoe.', 'Belastungsdyspnoe'],
          ['Schwindel', 'Schwindel unter Belastung.', 'Schwindel unter Belastung'],
          ['Palpitationen', 'Palpitationen unter Belastung.', 'Palpitationen unter Belastung'],
          ['muskuläre Erschöpfung', 'Limitierung durch muskuläre Erschöpfung.', ''],
          ['Claudicatio', 'Claudicatiobeschwerden unter Belastung.', 'Claudicatiobeschwerden'],
        ] },
      ],
    },
    {
      id: 'ekg', title: 'EKG', sicht: 'EKG', fields: [
        { id: 'ruheEkg', label: 'Ruhe-EKG', type: 'multi', normal: 'unauffällig', exclusive: ['unauffällig'], opts: [
          ['unauffällig', 'Im Ruhe-EKG Sinusrhythmus ohne Erregungsrückbildungsstörungen.', ''],
          ['Erregungsrückbildungsstörung', 'Erregungsrückbildungsstörungen im Ruhe-EKG.', 'Erregungsrückbildungsstörungen im Ruhe-EKG'],
          ['Linksschenkelblock', 'Linksschenkelblock im Ruhe-EKG.', 'Linksschenkelblock'],
          ['Rechtsschenkelblock', 'Rechtsschenkelblock im Ruhe-EKG.', 'Rechtsschenkelblock'],
          ['Linkshypertrophie', 'Zeichen der Linksherzhypertrophie im Ruhe-EKG.', 'EKG-Zeichen der Linkshypertrophie'],
          ['AV-Block I', 'AV-Block I° im Ruhe-EKG.', 'AV-Block I°'],
          ['Vorhofflimmern', 'Vorhofflimmern im Ruhe-EKG.', 'Vorhofflimmern'],
          ['Schrittmacher', 'Schrittmacherrhythmus im Ruhe-EKG.', 'Schrittmacherrhythmus'],
          ['Zustand nach Infarkt', 'Zeichen eines abgelaufenen Myokardinfarkts im Ruhe-EKG.', 'EKG-Zeichen eines abgelaufenen Myokardinfarkts'],
        ] },
        { id: 'stStrecke', label: 'ST-Strecke', type: 'radio', normal: 'unauffällig', measures: ['stSenkung'], opts: [
          ['unauffällig', 'Keine signifikanten ST-Streckenveränderungen unter Belastung.', ''],
          ['ST-Senkung', 'Signifikante horizontale bzw. deszendierende ST-Streckensenkung unter Belastung{feld:stAbleitung}{m}.', 'Signifikante ST-Streckensenkung unter Belastung'],
          ['aszendierende ST-Senkung', 'Aszendierende ST-Streckensenkung ohne Ischämiewert{feld:stAbleitung}{m}.', ''],
          ['ST-Hebung', 'ST-Streckenhebung unter Belastung{feld:stAbleitung}{m}.', 'ST-Streckenhebung unter Belastung'],
          ['nicht beurteilbar', 'ST-Strecke aufgrund der Ausgangsveränderungen nicht beurteilbar.', 'ST-Strecke nicht beurteilbar'],
        ] },
        { id: 'stAbleitung', label: 'Ableitungen', type: 'multi', fragment: true, wrap: ' in den Ableitungen {liste}', showIf: { field: 'stStrecke', in: ['ST-Senkung', 'aszendierende ST-Senkung', 'ST-Hebung'] }, opts: [
          ['I', 'I', ''], ['II', 'II', ''], ['III', 'III', ''], ['aVL', 'aVL', ''], ['aVF', 'aVF', ''],
          ['V1', 'V1', ''], ['V2', 'V2', ''], ['V3', 'V3', ''], ['V4', 'V4', ''], ['V5', 'V5', ''], ['V6', 'V6', ''],
        ] },
        { id: 'rhythmus', label: 'Rhythmus', type: 'multi', normal: 'keine', exclusive: ['keine'], opts: [
          ['keine', 'Keine Rhythmusstörungen unter Belastung und in der Erholung.', ''],
          ['vereinzelte VES', 'Vereinzelte ventrikuläre Extrasystolen.', ''],
          ['gehäufte VES', 'Gehäufte ventrikuläre Extrasystolen.', 'Gehäufte ventrikuläre Extrasystolen unter Belastung'],
          ['Couplets', 'Ventrikuläre Couplets bzw. Triplets.', 'Ventrikuläre Couplets unter Belastung'],
          ['nsVT', 'Nicht anhaltende ventrikuläre Tachykardie.', 'Nicht anhaltende ventrikuläre Tachykardie unter Belastung'],
          ['SVES', 'Vereinzelte supraventrikuläre Extrasystolen.', ''],
          ['supraventrikuläre Salven', 'Supraventrikuläre Salven.', 'Supraventrikuläre Salven unter Belastung'],
          ['neues Vorhofflimmern', 'Neu aufgetretenes Vorhofflimmern.', 'Belastungsinduziertes Vorhofflimmern'],
          ['AV-Block', 'Belastungsinduzierter AV-Block.', 'Belastungsinduzierter AV-Block'],
        ] },
      ],
    },
    {
      id: 'beurteilung', title: 'Gesamtbeurteilung', heading: 'Beurteilung', fields: [
        { id: 'gesamt', label: 'Ergebnis', type: 'radio', opts: [
          ['unauffällig', 'Klinisch und elektrokardiographisch unauffällige Ergometrie ohne Hinweis auf eine belastungsinduzierte Myokardischämie.', 'Ergometrie ohne Hinweis auf Belastungsischämie'],
          ['eingeschränkt aussagekräftig', 'Ergometrie ohne Ischämiezeichen, aufgrund der submaximalen Belastung jedoch nur eingeschränkt aussagekräftig.', 'Ergometrie ohne Ischämiezeichen, submaximal und eingeschränkt aussagekräftig'],
          ['ischämieverdächtig', 'Elektrokardiographisch ischämieverdächtige Ergometrie, weitere Abklärung empfohlen.', 'Ischämieverdächtige Ergometrie'],
          ['klinisch positiv', 'Klinisch positive, elektrokardiographisch unauffällige Ergometrie (Angina pectoris), weitere Abklärung empfohlen.', 'Klinisch positive Ergometrie (Angina pectoris)'],
          ['Rhythmusstörungen', 'Ergometrie mit belastungsinduzierten Rhythmusstörungen, ansonsten ohne Hinweis auf Ischämie.', 'Ergometrie mit belastungsinduzierten Rhythmusstörungen'],
          ['nicht beurteilbar', 'Ergometrie hinsichtlich einer Myokardischämie nicht beurteilbar.', 'Ergometrie hinsichtlich Myokardischämie nicht beurteilbar'],
        ] },
      ],
    },
    {
      id: 'sonstiges', title: 'Sonstiges', fields: [
        { id: 'freitext', label: 'Ergänzungen', type: 'text' },
        { id: 'empfehlung', label: 'Empfehlung', type: 'multi', placement: 'end', summary: false, satz: 'Empfehlung: {liste}.', opts: [
          ['Kontrolle 12 Monate', 'ergometrische Kontrolle in 12 Monaten', ''],
          ['Echokardiographie', 'Echokardiographie', ''],
          ['Stressecho', 'Stressechokardiographie', ''],
          ['Koronar-CT', 'Koronar-CT', ''],
          ['Myokardszintigraphie', 'Myokardszintigraphie bzw. Stress-MRT', ''],
          ['Koronarangiographie', 'invasive Koronarangiographie', ''],
          ['Langzeit-EKG', 'Langzeit-EKG', ''],
          ['Langzeit-Blutdruck', '24-Stunden-Blutdruckmessung', ''],
          ['Therapieanpassung', 'Anpassung der Therapie', ''],
          ['Training', 'regelmäßiges Ausdauertraining', ''],
        ] },
      ],
    },
  ];

  const SICHT_OPTIONS = ['eingeschränkt beurteilbar', 'nicht einsehbar'];
  const sichtId = (sectionId) => `${sectionId}Sicht`;

  // Standard-Textbausteine (Befundtext und Diagnose) je Feld und Auswahl
  const TEXTS = {};
  const DIAGNOSES = {};
  const FIELDS = [];

  for (const section of SECTIONS) {
    if (section.sicht) {
      // „Beurteilbarkeit“ steht in der Kopfzeile der Organkarte
      section.fields.unshift({
        id: sichtId(section.id), label: 'Beurteilbarkeit', type: 'radio', role: 'sicht', opts: [
          [SICHT_OPTIONS[0], `${section.sicht} eingeschränkt beurteilbar.`, ''],
          [SICHT_OPTIONS[1], `${section.sicht} nicht einsehbar.`, ''],
        ],
      });
    }
    for (const field of section.fields) {
      field.section = section.id;
      if (field.opts) {
        field.options = field.opts.map(([label]) => label);
        TEXTS[field.id] = Object.fromEntries(field.opts.map(([label, text]) => [label, text]));
        DIAGNOSES[field.id] = Object.fromEntries(field.opts.map(([label, , diag]) => [label, diag]));
        if (field.wrap !== undefined) TEXTS[field.id]._wrap = field.wrap;
        if (field.satz !== undefined) TEXTS[field.id]._satz = field.satz;
        delete field.opts;
      }
      FIELDS.push(field);
    }
  }

  const SECTION_BY_ID = Object.fromEntries(SECTIONS.map((s) => [s.id, s]));

  // Links/Rechts-Messungen: pair-ID → { r, l, abbr, unit, dec }
  const PAIRS = {};
  for (const m of MEASURES) {
    if (!m.pair) continue;
    PAIRS[m.pair] ||= { abbr: m.abbr, unit: m.unit, dec: m.dec, label: m.label };
    PAIRS[m.pair][m.side] = m.id;
  }

  const allFields = () => FIELDS;

  function isVisible(field, assess) {
    const cond = field.showIf;
    if (!cond) return true;
    const v = assess[cond.field] || '';
    if (cond.in) return cond.in.includes(v);
    if (cond.notIn) return !cond.notIn.includes(v);
    return true;
  }

  // Abschnitt aktiv? modules: eingeblendete Zusatzmodule, sex: 'm' | 'w' | '' (unbekannt = beide)
  function sectionActive(section, modules, sex) {
    if (section.module && !(modules && modules[section.module])) return false;
    if (section.sex && (sex === 'm' || sex === 'w') && sex !== section.sex) return false;
    return true;
  }

  // Feld wird ausgegeben? Berücksichtigt Modul, Geschlecht, showIf und „nicht einsehbar“.
  function fieldActive(field, assess, modules, sex) {
    const section = SECTION_BY_ID[field.section];
    if (!sectionActive(section, modules, sex) || !isVisible(field, assess)) return false;
    if (section.sicht && field.role !== 'sicht' && assess[sichtId(section.id)] === 'nicht einsehbar') return false;
    return true;
  }

  // ---------- Seitenangaben ----------
  const hasSide = (cur, s) => cur === s || cur === 'b';
  function addSide(cur, s) {
    if (s === 'b' || (cur && cur !== s)) return 'b';
    return s;
  }
  function removeSide(cur, s) {
    if (!cur || s === 'b') return undefined;
    if (cur === 'b') return s === 'r' ? 'l' : 'r';
    return cur === s ? undefined : cur;
  }

  // Wert für „Alles normal“; bei vorhandenem Wert nur leere Seiten ergänzen (oder undefined = nichts zu tun)
  function normalValue(field, current) {
    if (!field.normal) return undefined;
    const empty = current === undefined || current === '' || (Array.isArray(current) && !current.length);
    if (field.type === 'radio') return empty ? field.normal : undefined;
    if (field.type === 'multi') return empty ? [field.normal] : undefined;
    if (field.type === 'sides') {
      const value = { ...(current || {}) };
      const covered = { r: false, l: false };
      for (const s of Object.values(value)) for (const side of ['r', 'l']) if (hasSide(s, side)) covered[side] = true;
      const missing = ['r', 'l'].filter((side) => !covered[side]);
      if (!missing.length) return undefined;
      value[field.normal] = missing.reduce((cur, side) => addSide(cur, side), value[field.normal]);
      return value;
    }
    return undefined;
  }

  return {
    SIDE_LABEL, MODULES, MEASURES, COMBOS, COMPARE_MEASURES, SECTIONS, SECTION_BY_ID, PAIRS, TEXTS, DIAGNOSES, SICHT_OPTIONS,
    sichtId, allFields, isVisible, sectionActive, fieldActive, hasSide, addSide, removeSide, normalValue,
  };
});
