// Automatische Bewertung, Befundtext, Zusammenfassung, Diagnosen und Verlaufsvergleich.
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const deps = isNode
    ? [require('./schema'), require('./defaults')]
    : [root.ErgSchema, root.ErgDefaults];
  const m = factory(...deps);
  if (isNode) module.exports = m;
  else root.ErgReport = m;
})(typeof self !== 'undefined' ? self : this, function (Schema, Defaults) {
  const FIELDS = Schema.allFields();
  const FIELD_BY_ID = Object.fromEntries(FIELDS.map((f) => [f.id, f]));
  const MEASURE_BY_ID = Object.fromEntries(Schema.MEASURES.map((m) => [m.id, m]));
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const isEmpty = (v) => v === undefined || v === null || v === ''
    || (Array.isArray(v) ? !v.length : typeof v === 'object' && !Object.values(v).some(Boolean));

  // ---------- Bewertung nach Normwerten ----------

  function gradeRule(rule, value, sex) {
    let levels = rule.levels;
    if (rule.sex) {
      if (sex !== 'm' && sex !== 'w') return undefined;
      levels = levels[sex];
    }
    let result = null; // null = im Normbereich
    for (const lvl of levels || []) {
      const hit = rule.dir === 'low' ? value <= lvl.at : value >= lvl.at;
      if (hit) result = lvl.value;
    }
    return result;
  }

  // Liefert den vorgeschlagenen Wert für ein Feld oder undefined (keine Aussage möglich).
  function autoGrade(fieldId, norms, values, sex) {
    const norm = norms[fieldId];
    const field = FIELD_BY_ID[fieldId];
    if (!norm || !field) return undefined;
    const severity = (val) => field.options.indexOf(val);
    let best;
    for (const rule of norm.rules || []) {
      const x = values[rule.measure];
      if (!isNum(x)) continue;
      const g = gradeRule(rule, x, sex);
      if (g === undefined) continue;
      const val = g === null ? norm.base : g;
      if (norm.mode !== 'max') return val;
      if (best === undefined || severity(val) > severity(best)) best = val;
    }
    return best;
  }

  // Messwerte einer Seite unter dem Paar-Namen (z. B. nierenLaengeR → nierenLaenge)
  function sideValues(values, side) {
    const out = { ...values };
    for (const [pair, p] of Object.entries(Schema.PAIRS)) {
      if (isNum(values[p[side]])) out[pair] = values[p[side]];
      else delete out[pair];
    }
    return out;
  }

  function autoGradeAll(norms, values, sex) {
    const out = {};
    for (const f of FIELDS) {
      if (!f.auto) continue;
      if (f.type === 'sides') {
        const v = {};
        for (const side of ['r', 'l']) {
          const g = autoGrade(f.auto, norms, sideValues(values, side), sex);
          if (g !== undefined) v[g] = Schema.addSide(v[g], side);
        }
        if (Object.keys(v).length) out[f.id] = v;
      } else {
        const g = autoGrade(f.auto, norms, values, sex);
        if (g !== undefined) out[f.id] = g;
      }
    }
    return out;
  }

  // ---------- Formatierung ----------

  const formatNumber = (v, dec) => v.toFixed(dec).replace('.', ',');

  function formatValue(id, v) {
    const m = MEASURE_BY_ID[id];
    if (!m || !isNum(v)) return '';
    return `${formatNumber(v, m.dec)}${m.unit ? (m.unit[0] === '/' ? '' : ' ') + m.unit : ''}`;
  }

  const withAbbr = (abbr, s) => (abbr ? `${abbr} ${s}` : s);

  // Messwert für den Text. Links/Rechts-Paare: side 'r'/'l' = nur diese Seite, sonst beide vorhandenen.
  function formatMeasure(id, values, side) {
    const combo = (Schema.COMBOS || {})[id];
    if (combo) {
      const nums = combo.parts.map((p) => values[p]);
      if (!nums.every(isNum)) return '';
      return withAbbr(combo.abbr, `${nums.map((x) => formatNumber(x, 0)).join('/')}${combo.unit ? ' ' + combo.unit : ''}`);
    }
    const pair = Schema.PAIRS[id];
    if (pair) {
      const sides = side === 'r' || side === 'l' ? [side] : ['r', 'l'];
      const parts = sides.filter((s) => isNum(values[pair[s]])).map((s) => ({ s, text: formatValue(pair[s], values[pair[s]]) }));
      if (!parts.length) return '';
      if (sides.length === 1) return withAbbr(pair.abbr, parts[0].text);
      return withAbbr(pair.abbr, parts.map((p) => `${p.s === 'r' ? 're.' : 'li.'} ${p.text}`).join(', '));
    }
    const m = MEASURE_BY_ID[id];
    if (!m || !isNum(values[id])) return '';
    return withAbbr(m.abbr, formatValue(id, values[id]));
  }

  const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

  function joinList(items) {
    return items.length > 1 ? `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}` : items.join('');
  }

  function cleanup(text) {
    return String(text).replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,;])/g, '$1').replace(/\.\./g, '.').trim();
  }

  const sentenceCore = (s) => cleanup(s).replace(/[.\s]+$/, '');
  const sentence = (s) => {
    const t = capitalize(String(s).trim());
    return /[.!?]$/.test(t) ? t : `${t}.`;
  };

  // ---------- Textbausteine ----------

  // Platzhalter {m} {m:ID} {seite} {Einzahl|Mehrzahl} {feld:ID}
  const TOKEN = /\{(?:(feld|m):)?([A-Za-zÄÖÜäöüß]+)\}|\{([^{}|]*)\|([^{}|]*)\}/g;

  function renderTemplate(tpl, ctx) {
    return String(tpl).replace(TOKEN, (all, prefix, key, one, both) => {
      if (one !== undefined) return ctx.side === 'b' ? both : one;
      if (prefix === 'feld') return renderField(key, ctx, true);
      if (prefix === 'm') return measureText([key], ctx);
      if (key === 'm') return measureText((ctx.field && ctx.field.measures) || [], ctx);
      if (key === 'seite') return Schema.SIDE_LABEL[ctx.side] || '';
      return all;
    });
  }

  // Jeder Messwert erscheint pro Feld nur einmal (beim ersten Baustein, der ihn anfordert).
  function measureText(ids, ctx) {
    if (!ctx.withMeasures) return '';
    const parts = [];
    for (const id of ids) {
      const key = `${id}@${ctx.side || ''}`;
      if (ctx.used.has(key)) continue;
      const t = formatMeasure(id, ctx.values, ctx.side);
      if (!t) continue;
      parts.push(t);
      ctx.used.add(key);
    }
    return parts.length ? ` (${parts.join(ids.some((id) => Schema.PAIRS[id]) ? '; ' : ', ')})` : '';
  }

  // Gerenderte Bausteine aller gewählten Optionen eines Feldes. mode: 'text' | 'diag'; part: Teil einer Liste
  function optionItems(field, ctx, mode, part) {
    const value = ctx.assess[field.id];
    const stored = (mode === 'diag' ? ctx.diagTemplates : ctx.templates)[field.id] || {};
    const defaults = (mode === 'diag' ? Schema.DIAGNOSES : Schema.TEXTS)[field.id] || {};
    const tplFor = (opt) => {
      if (stored[opt] !== undefined) return stored[opt];
      if (defaults[opt] !== undefined) return defaults[opt];
      if (mode === 'diag') return '';
      if (field.type === 'sides') return `${capitalize(opt)} {seite}.`;
      return part ? opt : `${capitalize(opt)}.`;
    };
    const sub = { ...ctx, field, used: new Set(), withMeasures: mode === 'text' && ctx.settings.measuresMode === 'text' };
    const render = (opt, side) => renderTemplate(tplFor(opt), { ...sub, side });
    let items = [];
    if (field.type === 'radio' && field.options.includes(value)) items = [render(value)];
    else if (field.type === 'multi' && Array.isArray(value)) items = field.options.filter((o) => value.includes(o)).map((o) => render(o));
    else if (field.type === 'sides' && value && typeof value === 'object') items = field.options.filter((o) => value[o]).map((o) => render(o, value[o]));
    return items.filter((s) => s.trim());
  }

  const active = (field, ctx) => Schema.fieldActive(field, ctx.assess, ctx.settings.modules, ctx.sex);

  // Befundtext eines Feldes. fragment=true: als Einschub in einen anderen Baustein.
  function renderField(fieldId, ctx, fragment) {
    const field = FIELD_BY_ID[fieldId];
    if (!field || isEmpty(ctx.assess[fieldId]) || !active(field, ctx)) return '';
    if (field.type === 'text') return String(ctx.assess[fieldId]).trim();
    const tpls = { ...(Schema.TEXTS[fieldId] || {}), ...(ctx.templates[fieldId] || {}) };
    const items = optionItems(field, ctx, 'text', fragment || !!tpls._satz);
    if (!items.length) return '';
    if (field.type === 'multi') {
      if (fragment) return (tpls._wrap !== undefined ? tpls._wrap : ' ({liste})').replace('{liste}', joinList(items));
      if (tpls._satz) return tpls._satz.replace('{liste}', joinList(items));
    }
    return items.join(' ');
  }

  // ---------- Zusammenfassung & Diagnosen ----------

  function makeCtx({ values = {}, assess = {}, settings, sex = '' }) {
    return {
      values, assess, settings, sex,
      templates: settings.templates || Schema.TEXTS,
      diagTemplates: settings.diagTemplates || Schema.DIAGNOSES,
    };
  }

  // diag: Diagnosen (ohne Doppelte) | summary: Diagnosen + Hinweise zur Beurteilbarkeit | assessed: befundete Felder
  function findings(ctx) {
    const diag = [];
    const summary = [];
    let assessed = 0;
    for (const section of Schema.SECTIONS) {
      if (!Schema.sectionActive(section, ctx.settings.modules, ctx.sex)) continue;
      for (const f of section.fields) {
        if (f.type === 'text' || f.fragment || f.placement === 'end' || isEmpty(ctx.assess[f.id]) || !active(f, ctx)) continue;
        if (section.id !== 'allgemein') assessed++;
        if (f.summary === false) continue;
        if (f.role === 'sicht') {
          const s = sentenceCore(renderField(f.id, ctx, false));
          if (s) summary.push(s);
          continue;
        }
        for (const d of optionItems(f, ctx, 'diag').map(sentenceCore).filter(Boolean)) {
          if (diag.includes(d)) continue;
          diag.push(d);
          summary.push(d);
        }
      }
    }
    return { diag, summary, assessed };
  }

  function summaryText(ctx, found = findings(ctx)) {
    const cfg = ctx.settings.summary || {};
    if (cfg.enabled === false || !found.assessed) return '';
    const body = found.summary.length
      ? [...found.summary.map(sentence), cfg.restText || ''].join(' ').trim()
      : cfg.normalText || '';
    return body ? `${cfg.title || 'Zusammenfassung'}: ${body}` : '';
  }

  function diagnosesText(ctx, found = findings(ctx)) {
    const cfg = ctx.settings.diagnoses || {};
    if (cfg.enabled === false || !found.diag.length) return '';
    const title = cfg.title || 'Diagnosen';
    return cfg.asList
      ? [`${title}:`, ...found.diag.map((d) => `- ${d}`)].join('\n')
      : `${title}: ${found.diag.map(sentence).join(' ')}`;
  }

  // ---------- Verlaufsvergleich ----------

  const COMPARE_MEASURES = Schema.COMPARE_MEASURES;

  const deDate = (iso) => (iso ? String(iso).split('-').reverse().join('.') : '');

  // current/previous: { values (inkl. berechneter), assess }; ctx liefert Einstellungen und Geschlecht
  function comparisonItems(current, previous, ctx) {
    const items = [];
    let compared = 0;
    for (const id of COMPARE_MEASURES) {
      const a = current.values[id];
      const b = previous.values[id];
      if (!isNum(a) || !isNum(b)) continue;
      compared++;
      if (formatValue(id, a) !== formatValue(id, b)) items.push(`${MEASURE_BY_ID[id].text} ${formatValue(id, a)} (zuvor ${formatValue(id, b)})`);
    }
    const now = findings({ ...ctx, values: current.values, assess: current.assess });
    const before = findings({ ...ctx, values: previous.values, assess: previous.assess || {} });
    if (now.assessed && before.assessed) {
      compared++;
      const added = now.diag.filter((d) => !before.diag.includes(d));
      const gone = before.diag.filter((d) => !now.diag.includes(d));
      if (added.length) items.push(`neu: ${joinList(added)}`);
      if (gone.length) items.push(`nicht mehr beschrieben: ${joinList(gone)}`);
    }
    return { items, compared };
  }

  function comparisonText(current, previous, ctx) {
    if (!previous) return '';
    const { items, compared } = comparisonItems(current, previous, ctx);
    if (!compared) return '';
    const date = deDate(previous.datum);
    return items.length
      ? `Im Vergleich zur Voruntersuchung vom ${date}: ${items.join('; ')}.`
      : `Im Vergleich zur Voruntersuchung vom ${date}: Befunde und Messwerte unverändert.`;
  }

  // ---------- Befund ----------

  function measureList(values, settings = {}, sex = '') {
    const out = [];
    for (const section of Schema.SECTIONS) {
      if (!Schema.sectionActive(section, settings.modules, sex)) continue;
      const parts = [];
      const seenPairs = new Set();
      for (const m of Schema.MEASURES.filter((x) => x.section === section.id)) {
        if (m.pair) {
          if (seenPairs.has(m.pair)) continue;
          seenPairs.add(m.pair);
          const t = formatMeasure(m.pair, values);
          if (t) parts.push(t.replace(Schema.PAIRS[m.pair].abbr, Schema.PAIRS[m.pair].label));
        } else if (isNum(values[m.id])) {
          parts.push(`${m.label} ${formatValue(m.id, values[m.id])}`);
        }
      }
      if (parts.length) out.push(`${section.title}: ${parts.join(', ')}`);
    }
    return out;
  }

  // input: { values (inkl. berechneter), assess, settings, sex, previous? { datum, values, assess } }
  function generate({ values, assess, settings, sex = '', previous }) {
    const ctx = makeCtx({ values, assess, settings, sex });
    const blocks = [];
    const heading = (title, body) => (settings.sectionHeadings ? `${title}: ${body}` : body);

    if (settings.measuresMode === 'liste') {
      const list = measureList(values, settings, sex);
      if (list.length) blocks.push(['Messwerte:', ...list].join('\n'));
    }

    const lines = [];
    if (settings.befundText !== false) {
      for (const section of Schema.SECTIONS) {
        if (!Schema.sectionActive(section, settings.modules, sex)) continue;
        const sentences = section.fields
          .filter((f) => !f.fragment && f.type !== 'text' && f.placement !== 'end')
          .map((f) => renderField(f.id, ctx, false))
          .filter(Boolean);
        if (!sentences.length) continue;
        const body = cleanup(sentences.join(' '));
        lines.push(section.id === 'allgemein' ? body : heading(section.heading || section.title, body));
      }
    }
    const extra = renderField('freitext', ctx, false);
    if (extra) lines.push(extra);
    if (lines.length) blocks.push(lines.join('\n'));

    if (previous && settings.comparison && settings.comparison.enabled !== false) {
      const cmp = comparisonText({ values, assess }, previous, ctx);
      if (cmp) blocks.push(heading('Verlauf', cmp));
    }

    const found = findings(ctx);
    const summary = summaryText(ctx, found);
    if (summary) blocks.push(summary);
    const diagnoses = diagnosesText(ctx, found);
    if (diagnoses) blocks.push(diagnoses);

    for (const f of FIELDS.filter((x) => x.placement === 'end')) {
      const t = cleanup(renderField(f.id, ctx, false));
      if (t) blocks.push(t);
    }
    return blocks.join('\n\n');
  }

  return {
    isEmpty, autoGrade, autoGradeAll, formatNumber, formatValue, formatMeasure, renderTemplate, joinList, makeCtx,
    findings, summaryText, diagnosesText, comparisonItems, comparisonText, measureList, generate, COMPARE_MEASURES,
    FRAGMENT_FIELDS: Defaults.FRAGMENT_FIELDS,
  };
});
