(function () {
  const Schema = window.ErgSchema;
  const { MEASURES, SECTIONS, PAIRS, allFields, isVisible, sectionActive, sichtId } = Schema;
  const { SHARED_KEYS } = window.ErgDefaults;
  const { h, merge } = window.ErgSettingsUI;
  const Calc = window.ErgCalc;
  const Report = window.ErgReport;
  const api = window.api;
  const $ = (sel) => document.querySelector(sel);
  const FIELDS = allFields();
  const FIELD_IDS = new Set(FIELDS.map((f) => f.id));
  const MEASURE_BY_ID = Object.fromEntries(MEASURES.map((m) => [m.id, m]));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  // Spalten der Maske (feste Zuordnung, damit Karten beim Klicken nicht zwischen Spalten springen)
  const COLUMNS = [
    ['allgemein', 'belastung', 'herzfrequenz'],
    ['blutdruck', 'symptome', 'ekg'],
    ['beurteilung', 'sonstiges'],
  ];

  let settings;
  let state;
  let autoSet = new Set(); // Felder, deren Wert aktuell von der Automatik stammt
  let dirty = false;
  let profileStamp = null; // Stand des gemeinsamen Profils beim letzten Lesen/Schreiben
  const fieldViews = {};    // id -> { root, update }
  const derivedOutputs = {}; // id -> <output>
  const measureInputs = {};  // id -> <input>
  const prevHints = {};      // id -> <small> "zuvor …"
  const cards = [];          // { card, section, toggle }

  const today = () => new Date().toLocaleDateString('sv-SE'); // JJJJ-MM-TT in lokaler Zeit
  const deDate = (iso) => (iso ? iso.split('-').reverse().join('.') : '');
  const fmt = (v, dec) => v.toFixed(dec).replace('.', ',');

  function emptyState() {
    return {
      id: null, created: null,
      patient: { name: '', vorname: '', geburtsdatum: '', patId: '', sex: '', datum: today(), untersucher: settings.lastExaminer || '', indikation: '' },
      values: {}, assess: {}, manual: [],
      modules: { ...settings.modules },
      compare: settings.comparison.inReport !== false,
      reportText: '',
      textEdited: false, // Befundtext von Hand geändert → nicht mehr automatisch überschreiben
      gdt: null,      // { charset, testType, senderId, sentAt, file } bei Auftrag aus der Praxissoftware
      previous: null, // Vorbefund aus dem Archiv (wird nicht mitgespeichert)
    };
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  function setDirty(v) {
    dirty = v;
    const p = state.patient;
    const who = [p.name, p.vorname].filter(Boolean).join(', ');
    $('#record-status').textContent = `${state.id ? who || 'Befund' : 'Neuer Befund'}${dirty ? ' • ungespeichert' : ''}`;
  }

  // ---------- Einstellungen & gemeinsames Profil ----------

  const sharedSubset = (s) => Object.fromEntries(SHARED_KEYS.map((k) => [k, s[k]]));

  function applyShared(data) {
    const next = { ...settings };
    for (const k of SHARED_KEYS) if (data[k] !== undefined) next[k] = data[k];
    settings = merge(next);
  }

  async function connectProfile(path) {
    const r = await api.profileRead(path);
    if (r.ok) {
      const when = r.data.stamp ? new Date(r.data.stamp).toLocaleString('de-DE') : 'unbekannt';
      const from = r.data.savedBy ? ` an „${r.data.savedBy}“` : '';
      if (confirm(`Im gewählten Ordner liegt bereits ein gemeinsames Profil (zuletzt gespeichert ${when}${from}).\n\nOK = Einstellungen aus dem Profil übernehmen\nAbbrechen = das Profil mit den Einstellungen dieses Arbeitsplatzes überschreiben`)) {
        applyShared(r.data);
      }
      profileStamp = r.data.stamp || null;
      return true;
    }
    if (r.missing) {
      profileStamp = null;
      return true;
    }
    alert(`Das gemeinsame Profil kann nicht gelesen werden:\n${r.error}`);
    return false;
  }

  // Speichert lokal und – falls verbunden und gemeinsame Einstellungen betroffen – im gemeinsamen Profil.
  async function persistSettings(sharedChanged) {
    await api.saveSettings(settings);
    if (!sharedChanged || !settings.profile.path) return;
    let w = await api.profileWrite(settings.profile.path, sharedSubset(settings), profileStamp, false);
    if (w.conflict) {
      const overwrite = confirm('Das gemeinsame Profil wurde inzwischen an einem anderen Arbeitsplatz geändert.\n\nOK = Ihre Änderungen trotzdem speichern (überschreibt die anderen Änderungen)\nAbbrechen = Profil neu laden (Ihre Änderungen an gemeinsamen Einstellungen gehen verloren)');
      if (!overwrite) {
        applyShared(w.current);
        profileStamp = w.current.stamp || null;
        await api.saveSettings(settings);
        refreshAll();
        return;
      }
      w = await api.profileWrite(settings.profile.path, sharedSubset(settings), profileStamp, true);
    }
    if (w.ok) profileStamp = w.stamp;
    else toast('Gemeinsames Profil nicht erreichbar – Einstellungen nur an diesem Arbeitsplatz gespeichert');
  }

  // Übernimmt Änderungen anderer Arbeitsplätze (beim Zurückkehren ins Fenster).
  async function syncProfile() {
    if (!settings.profile.path || document.querySelector('dialog[open]')) return;
    const r = await api.profileRead(settings.profile.path);
    if (!r.ok || !r.data.stamp || r.data.stamp === profileStamp) return;
    applyShared(r.data);
    profileStamp = r.data.stamp;
    await api.saveSettings(settings);
    refreshAll();
    toast('Gemeinsame Einstellungen wurden von einem anderen Arbeitsplatz aktualisiert');
  }

  function refreshAll() {
    updateGdtUI();
    refresh(false);
  }

  function openSettings(tab) {
    window.ErgSettingsUI.open(settings, {
      api,
      tab,
      onSave: async (s) => {
        const previousPath = settings.profile.path;
        settings = s;
        if (s.profile.path && s.profile.path !== previousPath && !(await connectProfile(s.profile.path))) {
          settings.profile.path = previousPath;
        }
        await persistSettings(true);
        refreshAll();
        lookupPrevious();
        toast('Einstellungen gespeichert');
      },
    });
  }

  // ---------- Messwerte ----------

  function parseNum(s) {
    const t = String(s).trim().replace(',', '.');
    if (t === '') return undefined;
    const n = Number(t);
    return Number.isFinite(n) ? n : NaN;
  }

  function measureControl(m) {
    prevHints[m.id] = h('small', { class: 'prev', hidden: true });
    if (m.derived) return (derivedOutputs[m.id] = h('output', { title: m.text }, '–'));
    return (measureInputs[m.id] = h('input', {
      inputmode: 'decimal',
      title: `${m.text} [${m.unit}]`,
      oninput: (e) => {
        const n = parseNum(e.target.value);
        e.target.classList.toggle('invalid', Number.isNaN(n));
        if (n === undefined || Number.isNaN(n)) delete state.values[m.id];
        else state.values[m.id] = n;
        refresh(true);
      },
    }));
  }

  function buildCardMeasures(section) {
    const list = MEASURES.filter((m) => m.section === section.id);
    if (!list.length) return null;
    const wrap = h('div', { class: 'card-measures' });
    const seenPairs = new Set();
    for (const m of list) {
      if (m.pair) {
        if (seenPairs.has(m.pair)) continue;
        seenPairs.add(m.pair);
        const p = PAIRS[m.pair];
        const left = measureControl(MEASURE_BY_ID[p.l]);
        const right = measureControl(MEASURE_BY_ID[p.r]);
        wrap.append(h('div', { class: 'measure pair' },
          h('span', { class: 'm-label' }, p.label),
          h('span', { class: 'side-tag' }, 'li'), left, prevHints[p.l],
          h('span', { class: 'side-tag' }, 're'), right, prevHints[p.r],
          h('span', { class: 'unit' }, p.unit)));
      } else {
        const control = measureControl(m);
        wrap.append(h('label', { class: `measure${m.derived ? ' derived' : ''}` },
          h('span', { class: 'm-label' }, m.label), control, h('span', { class: 'unit' }, m.unit), prevHints[m.id]));
      }
    }
    return wrap;
  }

  // Alter und Soll-HF-Formel für die abgeleiteten Messwerte
  function calcContext(datum) {
    return { age: Calc.ageYears(state.patient.geburtsdatum, datum || state.patient.datum), hfBase: settings.calc && settings.calc.hfBase };
  }

  function computedValues() {
    return Calc.compute(state.values, state.assess, calcContext());
  }

  function previousComputed() {
    const prev = state.previous;
    if (!prev) return null;
    const assess = prev.assess || {};
    return { datum: prev.datum, assess, values: Calc.compute(prev.values || {}, assess, calcContext(prev.datum)) };
  }

  // ---------- Organkarten ----------

  function buildAssessments() {
    const root = $('#assessments');
    const columns = COLUMNS.map(() => h('div', { class: 'column' }));
    for (const section of SECTIONS) {
      const col = COLUMNS.findIndex((ids) => ids.includes(section.id));
      columns[col === -1 ? columns.length - 1 : col].append(buildCard(section));
    }
    root.append(...columns);
  }

  function buildCard(section) {
    const card = h('div', { class: 'card', 'data-section': section.id });
    // Kopfzeile: Titel | Modul-Schalter & Beurteilbarkeit | ✓ ×
    const middle = h('div', { class: 'card-head-middle' });
    const tools = h('div', { class: 'card-tools' });
    const head = h('div', { class: 'card-head' }, h('h3', {}, section.title), middle, tools);
    let toggle = null;
    if (section.module) {
      toggle = h('input', { type: 'checkbox', onchange: (e) => { state.modules[section.module] = e.target.checked; refresh(true); } });
      middle.append(h('label', { class: 'module-toggle' }, toggle, ' einblenden'));
    }
    const sicht = section.fields.find((f) => f.role === 'sicht');
    if (sicht) {
      fieldViews[sicht.id] = buildSicht(sicht);
      middle.append(fieldViews[sicht.id].root);
    }
    if (section.fields.some((f) => f.normal)) {
      tools.append(h('button', { class: 'mini ok', title: 'Leere Felder dieses Organs auf unauffällig setzen', onclick: () => applyNormal([section]) }, '✓'));
    }
    tools.append(h('button', { class: 'mini', title: 'Auswahl dieses Organs löschen', onclick: () => clearSections([section]) }, '×'));

    const body = h('div', { class: 'card-body' });
    const measures = buildCardMeasures(section);
    if (measures) body.append(measures);
    for (const field of section.fields) {
      if (field.role === 'sicht') continue;
      fieldViews[field.id] = buildField(field);
      body.append(fieldViews[field.id].root);
    }
    card.append(head, body);
    cards.push({ card, section, toggle });
    return card;
  }

  function buildSicht(field) {
    const chips = field.options.map((opt) => h('button', {
      class: 'chip sicht-chip',
      title: `${field.label}: ${opt}`,
      onclick: () => {
        state.assess[field.id] = state.assess[field.id] === opt ? '' : opt;
        refresh(true);
      },
    }, opt === 'nicht einsehbar' ? 'n. einsehbar' : 'eingeschr.'));
    return {
      root: h('div', { class: 'sicht' }, chips),
      update: () => chips.forEach((c, i) => c.setAttribute('aria-pressed', String(state.assess[field.id] === field.options[i]))),
    };
  }

  function markManual(field) {
    if (!field.auto) return;
    if (!state.manual.includes(field.id)) state.manual.push(field.id);
    autoSet.delete(field.id);
  }

  function toggleMulti(field, opt) {
    const cur = new Set(state.assess[field.id] || []);
    const exclusive = field.exclusive || [];
    if (cur.has(opt)) cur.delete(opt);
    else {
      if (exclusive.includes(opt)) cur.clear();
      else for (const x of exclusive) cur.delete(x);
      cur.add(opt);
    }
    state.assess[field.id] = field.options.filter((o) => cur.has(o));
  }

  // Seiten-Schalter: erneuter Klick hebt auf; li + re ergibt beidseits.
  function toggleSide(field, opt, side) {
    const value = { ...(state.assess[field.id] || {}) };
    const cur = value[opt];
    if (cur === side) {
      delete value[opt];
    } else {
      const next = side === 'b' || (cur && cur !== 'b') ? 'b' : side;
      value[opt] = next;
      const exclusive = field.exclusive || [];
      const conflicts = field.single || exclusive.includes(opt) ? field.options : exclusive;
      for (const o of conflicts) {
        if (o === opt || !value[o]) continue;
        for (const s of next === 'b' ? ['r', 'l'] : [next]) value[o] = Schema.removeSide(value[o], s);
        if (!value[o]) delete value[o];
      }
    }
    state.assess[field.id] = value;
    markManual(field);
  }

  function buildField(field) {
    const badge = h('span', { class: 'badge', hidden: true }, 'auto');
    const revert = h('button', {
      class: 'revert', hidden: true, title: 'Wieder automatisch bewerten',
      onclick: () => { state.manual = state.manual.filter((id) => id !== field.id); refresh(true); },
    }, '↺ auto');
    const label = h('div', { class: 'field-label' }, field.label, badge, revert);
    const root = h('div', { class: `field field-${field.type}` }, label);
    let update;

    if (field.type === 'radio' || field.type === 'multi') {
      const chips = field.options.map((opt) => h('button', {
        class: `chip${field.type === 'multi' ? ' multi' : ''}${opt === field.normal ? ' normal' : ''}`,
        onclick: () => {
          if (field.type === 'multi') toggleMulti(field, opt);
          else {
            state.assess[field.id] = state.assess[field.id] === opt ? '' : opt;
            markManual(field);
          }
          refresh(true);
        },
      }, opt));
      root.append(h('div', { class: 'chips' }, chips));
      update = () => {
        const v = state.assess[field.id];
        chips.forEach((c, i) => {
          const opt = field.options[i];
          c.setAttribute('aria-pressed', String(Array.isArray(v) ? v.includes(opt) : v === opt));
        });
      };
    } else if (field.type === 'sides') {
      const grid = h('div', { class: 'sides' }, h('span'), h('span', { class: 'side-head' }, 'Links'), h('span', { class: 'side-head' }, 'Beids.'), h('span', { class: 'side-head' }, 'Rechts'));
      const buttons = [];
      for (const opt of field.options) {
        grid.append(h('span', { class: `side-label${opt === field.normal ? ' normal' : ''}` }, opt));
        for (const side of ['l', 'b', 'r']) {
          const btn = h('button', {
            class: 'side-btn',
            title: `${opt} ${Schema.SIDE_LABEL[side]}`,
            onclick: () => { toggleSide(field, opt, side); refresh(true); },
          }, { l: 'li', b: 'bds', r: 're' }[side]);
          buttons.push({ btn, opt, side });
          grid.append(btn);
        }
      }
      root.append(grid);
      update = () => {
        const v = state.assess[field.id] || {};
        for (const { btn, opt, side } of buttons) btn.setAttribute('aria-pressed', String(v[opt] === side));
      };
    } else if (field.type === 'text') {
      const ta = h('textarea', {
        placeholder: 'Freitext, wird am Ende des organweisen Befunds angefügt',
        oninput: (e) => { state.assess[field.id] = e.target.value; setDirty(true); updateReport(); },
      });
      root.append(ta);
      update = () => { if (document.activeElement !== ta) ta.value = state.assess[field.id] || ''; };
    }

    return {
      root,
      update: (autoAvailable) => {
        update();
        root.hidden = !isVisible(field, state.assess);
        const isAuto = autoSet.has(field.id);
        root.classList.toggle('is-auto', isAuto);
        badge.hidden = !isAuto;
        revert.hidden = !(field.auto && state.manual.includes(field.id) && autoAvailable);
      },
    };
  }

  function applyAuto(values) {
    const auto = Report.autoGradeAll(settings.norms, values, state.patient.sex);
    if (!settings.autoGrade) return auto;
    for (const f of FIELDS) {
      if (!f.auto || state.manual.includes(f.id)) continue;
      if (auto[f.id] !== undefined) {
        state.assess[f.id] = auto[f.id];
        autoSet.add(f.id);
      } else if (autoSet.has(f.id)) {
        delete state.assess[f.id];
        autoSet.delete(f.id);
      }
    }
    return auto;
  }

  // Leere Felder (bzw. fehlende Seiten) auf den Normalbefund setzen; gewählte Befunde bleiben.
  function applyNormal(sections) {
    let count = 0;
    for (const section of sections) {
      if (!sectionActive(section, state.modules, state.patient.sex)) continue;
      if (section.sicht && state.assess[sichtId(section.id)] === 'nicht einsehbar') continue;
      for (const f of section.fields) {
        if (!isVisible(f, state.assess)) continue;
        const v = Schema.normalValue(f, state.assess[f.id]);
        if (v === undefined) continue;
        state.assess[f.id] = v;
        count++;
      }
    }
    refresh(true);
    return count;
  }

  function clearSections(sections) {
    for (const section of sections) {
      for (const f of section.fields) {
        delete state.assess[f.id];
        autoSet.delete(f.id);
      }
      const ids = new Set(section.fields.map((f) => f.id));
      state.manual = state.manual.filter((id) => !ids.has(id));
    }
    refresh(true);
  }

  function refresh(changed) {
    const values = computedValues();
    const auto = applyAuto(values);
    for (const m of MEASURES) {
      if (!m.derived) continue;
      const v = values[m.id];
      derivedOutputs[m.id].textContent = isNum(v) ? fmt(v, m.dec) : '–';
    }
    updatePreviousUI();
    for (const f of FIELDS) fieldViews[f.id].update(auto[f.id] !== undefined);
    const sex = state.patient.sex;
    for (const { card, section, toggle } of cards) {
      card.hidden = !!(section.sex && (sex === 'm' || sex === 'w') && sex !== section.sex);
      if (toggle) {
        const on = !!state.modules[section.module];
        toggle.checked = on;
        card.classList.toggle('collapsed', !on);
      }
      card.classList.toggle('not-visible', !!section.sicht && state.assess[sichtId(section.id)] === 'nicht einsehbar');
    }
    if (changed) setDirty(true);
    updateReport();
  }

  // ---------- Befundtext ----------

  function buildReportText() {
    return Report.generate({
      values: computedValues(),
      assess: state.assess,
      settings: { ...settings, modules: state.modules },
      sex: state.patient.sex,
      previous: state.compare ? previousComputed() : null,
    });
  }

  function updateReport() {
    const area = $('#report');
    if (!state.textEdited) {
      const text = buildReportText();
      if (area.value !== text) area.value = text;
      state.reportText = text;
    }
    $('#edited-bar').hidden = !state.textEdited;
    const mode = $('#report-mode');
    mode.textContent = state.textEdited ? 'von Hand bearbeitet' : 'wird automatisch erstellt';
    mode.classList.toggle('edited', state.textEdited);
  }

  function regenerate() {
    if (state.textEdited && !confirm('Befundtext neu erstellen? Ihre Änderungen am Text gehen dabei verloren.')) return;
    state.textEdited = false;
    updateReport();
    setDirty(true);
    toast('Befundtext neu erstellt');
  }

  function copyReport() {
    api.copyText($('#report').value).then(() => toast('Befundtext in die Zwischenablage kopiert'));
  }

  // ---------- Vorbefund ----------

  let prevTimer = null;
  let prevSeq = 0;

  function schedulePreviousLookup() {
    clearTimeout(prevTimer);
    prevTimer = setTimeout(lookupPrevious, 350);
  }

  async function lookupPrevious() {
    const p = state.patient;
    const seq = ++prevSeq;
    if (settings.comparison.enabled === false || !(p.patId || (p.name && p.geburtsdatum))) {
      if (state.previous) { state.previous = null; refresh(false); }
      return;
    }
    let prev = null;
    try {
      prev = await api.findPrevious({ patient: p, excludeId: state.id, beforeDate: p.datum });
    } catch {
      prev = null; // gesperrtes Archiv: kein Vergleich, keine Rückfrage beim Tippen
    }
    if (seq !== prevSeq) return; // inzwischen neue Suche gestartet
    state.previous = prev || null;
    refresh(false);
  }

  function updatePreviousUI() {
    const prev = settings.comparison.enabled !== false ? previousComputed() : null;
    $('#prev-strip').hidden = !prev;
    for (const m of MEASURES) {
      const v = prev && prev.values[m.id];
      const hint = prevHints[m.id];
      hint.hidden = !isNum(v);
      hint.textContent = isNum(v) ? `zuvor ${fmt(v, m.dec)}` : '';
    }
    if (prev) {
      $('#prev-date').textContent = deDate(prev.datum) || 'ohne Datum';
      $('#prev-compare').checked = !!state.compare;
    }
  }

  function showPreviousReport() {
    const prev = state.previous;
    if (!prev) return;
    $('#prev-dialog-title').textContent = `Vorbefund vom ${deDate(prev.datum) || 'ohne Datum'}`;
    $('#prev-dialog-text').textContent = prev.reportText || '(Für diesen Befund wurde kein Befundtext gespeichert.)';
    $('#prev-dialog').showModal();
  }

  // ---------- Vorlagen ----------

  function hidePresetMenu() {
    $('#preset-menu').hidden = true;
  }

  function renderPresetMenu() {
    const menu = $('#preset-menu');
    menu.textContent = '';
    for (const preset of settings.presets) {
      menu.append(h('button', { class: 'menu-item', onclick: () => { hidePresetMenu(); applyPreset(preset); } }, preset.name));
    }
    if (!settings.presets.length) menu.append(h('div', { class: 'menu-empty' }, 'Noch keine Vorlagen'));
    menu.append(h('hr'), h('button', { class: 'menu-item', onclick: () => { hidePresetMenu(); saveAsPreset(); } }, 'Aktuelle Auswahl als Vorlage speichern …'));
  }

  function applyPreset(preset) {
    for (const [id, value] of Object.entries(preset.assess || {})) {
      if (!FIELD_IDS.has(id)) continue;
      state.assess[id] = structuredClone(value);
      state.manual = state.manual.filter((x) => x !== id);
      autoSet.delete(id);
    }
    if (preset.modules) state.modules = { ...state.modules, ...preset.modules };
    refresh(true); // Messwerte und automatische Bewertung haben Vorrang
    toast(`Vorlage „${preset.name}“ angewendet`);
  }

  async function saveAsPreset() {
    const name = await askText('Vorlage speichern', 'Name der Vorlage (z. B. „Hypertensive Reaktion“)', '');
    if (!name) return;
    const assess = {};
    for (const f of FIELDS) {
      const v = state.assess[f.id];
      if (f.type === 'text' || Report.isEmpty(v)) continue;
      assess[f.id] = structuredClone(v);
    }
    const existing = settings.presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing && !confirm(`Vorlage „${existing.name}“ überschreiben?`)) return;
    const preset = { id: existing ? existing.id : `v${Date.now()}`, name, assess, modules: { ...state.modules } };
    settings.presets = existing ? settings.presets.map((p) => (p === existing ? preset : p)) : [...settings.presets, preset];
    await persistSettings(true);
    toast(`Vorlage „${name}“ gespeichert`);
  }

  function askText(title, label, value) {
    return new Promise((resolve) => {
      const dlg = $('#prompt-dialog');
      let result = null;
      dlg.textContent = '';
      const input = h('input', { type: 'text', value: value || '' });
      const form = h('form', { onsubmit: (e) => { e.preventDefault(); result = input.value.trim() || null; dlg.close(); } },
        h('header', {}, h('h2', {}, title)),
        h('div', { class: 'prompt-body' }, h('label', {}, label, input)),
        h('footer', {}, h('div', { class: 'spacer' }),
          h('button', { type: 'button', onclick: () => dlg.close() }, 'Abbrechen'),
          h('button', { type: 'submit', class: 'primary' }, 'OK')));
      dlg.append(form);
      dlg.onclose = () => resolve(result);
      dlg.showModal();
      input.focus();
    });
  }

  // ---------- Druck / PDF ----------

  function fillPrintView() {
    const p = state.patient;
    const pr = settings.practice;
    const row = (k, v) => [h('dt', {}, k), h('dd', {}, v || '–')];
    const view = $('#print-view');
    view.textContent = '';
    view.append(
      h('div', { class: 'pv-head' },
        h('div', { class: 'pv-title' }, 'Ergometrie'),
        h('div', { class: 'pv-practice' }, [pr.name, pr.address].filter(Boolean).join('\n'))),
      h('dl', { class: 'pv-patient' },
        row('Patient', [p.name, p.vorname].filter(Boolean).join(', ')), row('Geburtsdatum', deDate(p.geburtsdatum)),
        row('Pat.-ID', p.patId), row('Untersuchung', deDate(p.datum)),
        row('Indikation', p.indikation), row('Untersucher', p.untersucher)),
      h('div', { class: 'pv-text' }, $('#report').value),
      h('div', { class: 'pv-sign' }, p.untersucher || 'Unterschrift'),
      pr.footer ? h('div', { class: 'pv-footer' }, pr.footer) : null,
    );
  }

  function pdfName() {
    const p = state.patient;
    const parts = ['Ergometrie', p.name, p.vorname, p.datum].filter(Boolean).join('_');
    return `${parts.replace(/[^\p{L}\p{N}_.-]+/gu, '-')}.pdf`;
  }

  // ---------- Laden / Speichern ----------

  function loadIntoUI() {
    for (const input of document.querySelectorAll('[data-p]')) input.value = state.patient[input.dataset.p] || '';
    for (const [id, input] of Object.entries(measureInputs)) {
      const v = state.values[id];
      input.value = typeof v === 'number' ? String(v).replace('.', ',') : '';
      input.classList.remove('invalid');
    }
    $('#report').value = state.reportText || '';
    autoSet = new Set();
    refresh(false);
    setDirty(false);
    lookupPrevious();
  }

  // Archivzugriff; ist das verschlüsselte Archiv gesperrt, wird zuerst nach Passwort bzw. Code gefragt.
  async function archiveCall(fn) {
    try {
      return await fn();
    } catch (err) {
      if (!/ARCHIVE_LOCKED/.test(String(err && err.message))) {
        alert(`Archivfehler: ${window.ErgSecurity.cleanError(err)}`);
        return null;
      }
      if (!(await window.ErgSecurity.unlockFlow(api))) return null;
      return fn();
    }
  }

  function confirmDiscard() {
    return !dirty || confirm('Ungespeicherte Änderungen verwerfen?');
  }

  async function save() {
    const p = state.patient;
    if (!p.name && !p.patId) {
      toast('Bitte Name oder Patienten-ID eingeben');
      document.querySelector('[data-p="name"]').focus();
      return;
    }
    state.reportText = $('#report').value;
    const saved = await archiveCall(() => api.saveRecord({
      id: state.id, created: state.created, patient: p, values: state.values, assess: state.assess,
      manual: state.manual, modules: state.modules, reportText: state.reportText, textEdited: state.textEdited, gdt: state.gdt,
    }));
    if (!saved) {
      toast('Archiv gesperrt – der Befund wurde nicht gespeichert');
      return;
    }
    state.id = saved.id;
    state.created = saved.created;
    if (p.untersucher && p.untersucher !== settings.lastExaminer) {
      settings.lastExaminer = p.untersucher;
      persistSettings(false);
    }
    setDirty(false);
    toast('Befund gespeichert');
  }

  function stateFromRecord(rec) {
    const base = emptyState();
    return {
      ...base,
      ...rec,
      patient: { ...base.patient, ...rec.patient },
      modules: { ...base.modules, ...(rec.modules || {}) },
      textEdited: rec.textEdited !== undefined ? rec.textEdited : !!rec.reportText,
      compare: base.compare,
      previous: null,
    };
  }

  async function openArchive(initialSearch) {
    const dialog = $('#archive-dialog');
    const list = $('#archive-list');
    const search = $('#archive-search');
    $('#archive-path').textContent = await api.archiveDir();
    let records = await archiveCall(() => api.listRecords());
    if (!records) return;

    const render = () => {
      const q = search.value.trim().toLowerCase();
      const rows = records.filter((r) => {
        const p = r.patient || {};
        return !q || [p.name, p.vorname, p.patId, deDate(p.datum), deDate(p.geburtsdatum)].join(' ').toLowerCase().includes(q);
      });
      list.textContent = '';
      if (!rows.length) { list.append(h('p', { class: 'hint' }, records.length ? 'Keine Treffer.' : 'Noch keine Befunde gespeichert.')); return; }
      list.append(h('table', {},
        h('thead', {}, h('tr', {}, ['Untersuchung', 'Name', 'Geb.-Datum', 'Pat.-ID', 'Geändert', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, rows.map((r) => {
          const p = r.patient || {};
          return h('tr', { class: 'clickable', ondblclick: () => openRecord(r.id) },
            h('td', {}, deDate(p.datum)),
            h('td', {}, [p.name, p.vorname].filter(Boolean).join(', ')),
            h('td', {}, deDate(p.geburtsdatum)),
            h('td', {}, p.patId || ''),
            h('td', {}, new Date(r.updated).toLocaleString('de-DE')),
            h('td', {},
              h('button', { onclick: () => openRecord(r.id) }, 'Öffnen'), ' ',
              h('button', { onclick: async () => {
                if (!confirm('Befund in den Papierkorb verschieben?')) return;
                await api.deleteRecord(r.id);
                records = records.filter((x) => x.id !== r.id);
                if (state.id === r.id) { state.id = null; setDirty(true); }
                render();
              } }, 'Löschen')));
        }))));
    };

    async function openRecord(id) {
      if (!confirmDiscard()) return;
      const rec = await archiveCall(() => api.loadRecord(id));
      if (!rec) { toast('Befund konnte nicht geladen werden'); return; }
      state = stateFromRecord(rec);
      loadIntoUI();
      dialog.close();
    }

    search.oninput = render;
    search.value = typeof initialSearch === 'string' ? initialSearch : '';
    render();
    dialog.showModal();
  }

  // ---------- Praxissoftware (GDT) ----------

  let pendingGdt = null;
  let gdtStatus = { state: 'off' };

  // Ampel: Zustand aus dem Hauptprozess → Farbe, Text, Hinweis
  function statusView(status, g) {
    const name = g.pvsName || 'Praxissoftware';
    const time = (ms) => new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    switch (status.state) {
      case 'unconfigured':
        return { cls: 'err', text: 'GDT: kein Ordner', tip: 'Kein Austauschordner eingestellt. Klicken → Einstellungen → Praxissoftware (GDT).' };
      case 'unreachable':
        return { cls: 'err', text: 'GDT-Ordner nicht erreichbar', tip: `Der Austauschordner ${g.dir} ist nicht erreichbar – z. B. Server ausgeschaltet, Netzwerk getrennt oder Ordner gelöscht. Aufträge aus ${name} kommen so nicht an.` };
      case 'waiting':
        return { cls: 'warn', text: 'Befund wartet auf Abholung', tip: `Der gesendete Befund (${status.file}) liegt seit ${time(status.since)} Uhr im Austauschordner und wurde von ${name} noch nicht abgeholt. Stimmen Dateikürzel und Ordner in ${name}?` };
      case 'ok':
        return { cls: 'ok', text: `GDT: ${name}`, tip: `Verbunden: Austauschordner ${g.dir} ist erreichbar, keine Befunde warten auf Abholung.` };
      default:
        return null;
    }
  }

  function updateGdtUI() {
    const g = settings.gdt;
    const name = g.pvsName || 'Praxissoftware';
    $('#btn-gdt-send').hidden = !g.enabled;
    $('#btn-gdt-send').textContent = `An ${name} senden`;
    const badge = $('#gdt-badge');
    const status = !g.enabled ? { state: 'off' } : gdtStatus.state === 'off' ? { state: g.dir ? 'ok' : 'unconfigured' } : gdtStatus;
    const view = statusView(status, g);
    badge.hidden = !view;
    if (!view) return;
    badge.className = `gdt-badge ${view.cls}`;
    badge.textContent = view.text;
    badge.title = view.tip;
  }

  function handleGdtRequest(req) {
    const who = [req.patient.name, req.patient.vorname].filter(Boolean).join(', ') || req.patient.patId || 'unbekannt';
    if (req.type === 'anzeigen') {
      openArchive(req.patient.patId || req.patient.name);
      return;
    }
    if (req.type !== 'untersuchung' && req.type !== 'stammdaten') {
      toast(`GDT-Satzart ${req.satzart} wird nicht unterstützt`);
      return;
    }
    if (dirty) {
      pendingGdt = req;
      $('#gdt-banner-text').textContent = `Neuer Auftrag von ${settings.gdt.pvsName || 'der Praxissoftware'}: ${who}`;
      $('#gdt-banner').hidden = false;
      return;
    }
    applyGdtRequest(req);
  }

  function applyGdtRequest(req) {
    pendingGdt = null;
    $('#gdt-banner').hidden = true;
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    state = emptyState();
    for (const [k, v] of Object.entries(req.patient)) if (v) state.patient[k] = v;
    if (req.datum) state.patient.datum = req.datum;
    state.gdt = { charset: req.charset, testType: req.testType, senderId: req.senderId };
    loadIntoUI();
    const who = [state.patient.name, state.patient.vorname].filter(Boolean).join(', ');
    toast(`Patient übernommen: ${who || state.patient.patId}`);
  }

  async function sendToPvs() {
    const p = state.patient;
    const name = settings.gdt.pvsName || 'Praxissoftware';
    if (!$('#report').value.trim()) {
      alert('Der Befundtext ist leer – bitte zuerst Befunde auswählen.');
      return;
    }
    if (!p.patId && !confirm(`Keine Patientennummer vorhanden. ${name} ordnet den Befund dann dem gerade geöffneten Patienten zu. Trotzdem senden?`)) return;
    fillPrintView();
    const values = computedValues();
    const measures = MEASURES
      .filter((m) => isNum(values[m.id]))
      .map((m) => ({ id: m.id.toUpperCase().slice(0, 20), label: m.text, value: values[m.id].toFixed(m.dec), unit: m.unit }));
    const res = await api.gdtSend({
      patient: p,
      reportText: $('#report').value,
      measures,
      charset: state.gdt && state.gdt.charset,
      testType: state.gdt && state.gdt.testType,
    });
    if (!res.ok) {
      alert(res.error);
      return;
    }
    state.reportText = $('#report').value;
    state.gdt = { ...(state.gdt || {}), sentAt: new Date().toISOString(), file: res.file };
    if (settings.gdt.autoSave && (p.name || p.patId)) await save();
    else setDirty(true);
    toast(`Befund an ${name} übergeben`);
  }

  // ---------- Start ----------

  function bindUI() {
    const PREV_KEYS = ['patId', 'name', 'vorname', 'geburtsdatum', 'datum'];
    for (const input of document.querySelectorAll('[data-p]')) {
      input.addEventListener('input', () => {
        state.patient[input.dataset.p] = input.value;
        refresh(true);
        if (PREV_KEYS.includes(input.dataset.p)) schedulePreviousLookup();
      });
    }
    $('#report').addEventListener('input', () => {
      state.textEdited = true;
      state.reportText = $('#report').value;
      setDirty(true);
      updateReport();
    });
    $('#btn-regenerate').onclick = regenerate;
    $('#btn-copy').onclick = copyReport;
    $('#btn-pdf').onclick = async () => { fillPrintView(); if (await api.exportPdf(pdfName())) toast('PDF gespeichert'); };
    $('#btn-print').onclick = () => { fillPrintView(); api.print(); };
    $('#btn-save').onclick = save;
    $('#btn-archive').onclick = () => openArchive();
    $('#btn-gdt-send').onclick = sendToPvs;
    $('#gdt-banner-apply').onclick = () => { if (pendingGdt) applyGdtRequest(pendingGdt); };
    $('#gdt-banner-dismiss').onclick = () => {
      if (!confirm('Auftrag wirklich ignorieren? Er müsste in der Praxissoftware neu gestartet werden.')) return;
      pendingGdt = null;
      $('#gdt-banner').hidden = true;
    };
    $('#btn-new').onclick = () => { if (confirmDiscard()) { state = emptyState(); loadIntoUI(); } };
    $('#btn-all-normal').onclick = () => {
      const n = applyNormal(SECTIONS);
      toast(n ? `${n} leere Felder auf unauffällig gesetzt` : 'Alle Felder sind bereits ausgefüllt');
    };
    $('#btn-clear-all').onclick = () => {
      if (Object.values(state.assess).some((v) => !Report.isEmpty(v)) && !confirm('Alle Auswahlen löschen? Patientendaten und Messwerte bleiben erhalten.')) return;
      clearSections(SECTIONS);
    };
    $('#btn-reset-auto').onclick = () => {
      state.manual = [];
      refresh(true);
      toast('Automatische Bewertung angewendet');
    };
    $('#btn-presets').onclick = (e) => {
      e.stopPropagation();
      const menu = $('#preset-menu');
      if (menu.hidden) { renderPresetMenu(); menu.hidden = false; } else menu.hidden = true;
    };
    document.addEventListener('click', (e) => { if (!e.target.closest('#preset-menu')) hidePresetMenu(); });
    $('#prev-show').onclick = showPreviousReport;
    $('#prev-compare').onchange = (e) => { state.compare = e.target.checked; refresh(false); };
    $('#btn-settings').onclick = () => openSettings();
    $('#gdt-badge').onclick = () => openSettings('gdt');
    for (const btn of document.querySelectorAll('[data-close]')) btn.onclick = () => btn.closest('dialog').close();

    document.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key === 'Enter') { e.preventDefault(); copyReport(); }
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
    });
    window.addEventListener('focus', () => { syncProfile(); });
  }

  async function init() {
    settings = merge(await api.loadSettings());
    if (settings.profile.path) {
      const r = await api.profileRead(settings.profile.path);
      if (r.ok) {
        applyShared(r.data);
        profileStamp = r.data.stamp || null;
      } else if (!r.missing) {
        setTimeout(() => toast('Gemeinsames Profil nicht erreichbar – es werden die lokal gespeicherten Einstellungen verwendet'), 800);
      }
    }
    state = emptyState();
    buildAssessments();
    bindUI();
    loadIntoUI();
    updateGdtUI();
    api.onGdtRequest(handleGdtRequest);
    api.onGdtStatus((s) => { gdtStatus = s; updateGdtUI(); });
    const initial = await api.gdtReady();
    if (initial) { gdtStatus = initial; updateGdtUI(); }
    // Verschlüsseltes, gesperrtes Archiv: gleich beim Start entsperren lassen (kann übersprungen werden)
    const security = await api.archiveSecurityStatus().catch(() => null);
    if (security && security.encrypted && !security.unlocked && (await window.ErgSecurity.unlockFlow(api))) lookupPrevious();
  }

  init();
})();
