// Abgeleitete Messwerte (Soll-Herzfrequenz, Anteile, METs, Blutdruckanstieg, Alter).
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.ErgCalc = m;
})(typeof self !== 'undefined' ? self : this, function () {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const has = (...vs) => vs.every((v) => num(v) !== undefined);

  // Alter in vollen Jahren am Untersuchungstag (Datumsangaben als JJJJ-MM-TT)
  function ageYears(birthIso, examIso) {
    const b = String(birthIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const e = String(examIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!b || !e) return undefined;
    let age = Number(e[1]) - Number(b[1]);
    if (e[2] + e[3] < b[2] + b[3]) age -= 1;
    return age >= 0 && age < 130 ? age : undefined;
  }

  // Geschätzte Belastbarkeit in MET aus der Fahrradleistung (ACSM-Gleichung):
  // VO2 [ml/kg/min] = 10,8 × W/kg + 7; 1 MET = 3,5 ml/kg/min
  const metsFromWattPerKg = (wattKg) => (10.8 * wattKg + 7) / 3.5;

  // values: eingegebene Messwerte (Zahlen); ctx: { age, hfBase } (Soll-HF = hfBase − Alter)
  function compute(values, assess = {}, ctx = {}) {
    const v = { ...values };
    const out = {};
    const put = (k, x) => { if (num(x) !== undefined && Number.isFinite(x)) out[k] = x; };

    const hfBase = num(ctx.hfBase) || 220;
    if (num(ctx.age) !== undefined) put('hfSoll', hfBase - ctx.age);
    if (has(out.hfSoll, v.hfMax) && out.hfSoll > 0) put('hfProzent', (v.hfMax / out.hfSoll) * 100);
    if (has(out.hfSoll, v.hfMax, v.hfRuhe) && out.hfSoll > v.hfRuhe) {
      put('chronoIndex', ((v.hfMax - v.hfRuhe) / (out.hfSoll - v.hfRuhe)) * 100);
    }
    if (has(v.hfMax, v.hfErh1)) put('hfErholung', v.hfMax - v.hfErh1);

    if (has(v.rrSysMax, v.rrSysRuhe)) put('rrAnstieg', v.rrSysMax - v.rrSysRuhe);
    if (has(v.hfMax, v.rrSysMax)) put('rpp', v.hfMax * v.rrSysMax);

    if (has(v.maxWatt, v.gewicht) && v.gewicht > 0) {
      put('wattKg', v.maxWatt / v.gewicht);
      put('mets', metsFromWattPerKg(out.wattKg));
    }
    return { ...v, ...out };
  }

  return { ageYears, metsFromWattPerKg, compute };
});
