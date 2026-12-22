// ═══════════════════════════════════════════════════════════
//  ESPACE ADAM — MES FINANCES
//  Lit les opérations des banques (via le serveur Cloudflare), les classe par catégorie et compare
//  les revenus et dépenses fixes prévus à ce qui est réellement passé sur les comptes.
//
//  Ce fichier est public (GitHub Pages) : il ne contient AUCUNE donnée personnelle, seulement des
//  enseignes publiques courantes. Les lignes d'Adam (employeur, propriétaire, abonnements, montants
//  prévus) sont enregistrées sur le serveur (Cloudflare KV, derrière le mot de passe du serveur).
// ═══════════════════════════════════════════════════════════

// ── Logique pure (sans écran) : classement, totaux du mois, récurrents ──
const FIN = (() => {
  const CATS = {
    salaire:   { label: 'Salaire',                      kind: 'in',       color: '#12b76a' },
    aide:      { label: 'Aides et allocations',         kind: 'in',       color: '#47cd89' },
    rev:       { label: 'Autres entrées',               kind: 'in',       color: '#86e0b0' },
    logement:  { label: 'Logement',                     kind: 'out',      color: '#7c3aed' },
    energie:   { label: 'Énergie et eau',               kind: 'out',      color: '#f79009' },
    telecom:   { label: 'Téléphone et internet',        kind: 'out',      color: '#0ba5ec' },
    transport: { label: 'Transport',                    kind: 'out',      color: '#2e90fa' },
    abo:       { label: 'Abonnements',                  kind: 'out',      color: '#ee46bc' },
    sport:     { label: 'Sport',                        kind: 'out',      color: '#16b364' },
    courses:   { label: 'Courses',                      kind: 'out',      color: '#d444f1' },
    resto:     { label: 'Restos et cafés',              kind: 'out',      color: '#fb6514' },
    shopping:  { label: 'Shopping',                     kind: 'out',      color: '#9e77ed' },
    sante:     { label: 'Santé',                        kind: 'out',      color: '#06aed4' },
    cash:      { label: 'Espèces',                      kind: 'out',      color: '#667085' },
    frais:     { label: 'Frais bancaires',              kind: 'out',      color: '#f04438' },
    impots:    { label: 'Impôts, amendes, saisies',     kind: 'out',      color: '#b42318' },
    autre:     { label: 'Autres dépenses',              kind: 'out',      color: '#98a2b3' },
    virement:  { label: 'Virements et dépôts (exclus)', kind: 'transfer', color: '#d0d5dd' }
  };

  let _today = null;
  const today = () => _today || new Date().toISOString().slice(0, 10);
  const setToday = d => { _today = d; };
  const r2 = n => Math.round(n * 100) / 100;

  // texte comparable : majuscules, sans accents ni ponctuation
  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()
    .replace(/[^A-Z0-9&+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // mot-clé : mot entier (« FREE » ne touche pas « FREEMAN ») ; « LECLER* » = commence par
  const compile = k => {
    k = String(k == null ? '' : k).trim();
    const star = k.endsWith('*');
    const n = norm(star ? k.slice(0, -1) : k);
    return n ? { n, star } : null;
  };
  const hit = (text, k) => (' ' + text + ' ').includes(k.star ? ' ' + k.n : ' ' + k.n + ' ');

  // Enseignes publiques courantes, dans l'ordre de priorité (« UBER EATS » avant « UBER »).
  // only 'in' = ne vaut que pour une entrée d'argent.
  const DICT_SRC = [
    ['salaire',   'in', ['SALAIRE', 'PAIE', 'REMUNERATION', 'SALARY']],
    ['aide',      'in', ['FRANCE TRAVAIL', 'POLE EMPLOI', 'ALLOCATION', 'ALLOCATIONS', 'CAF', 'APL', 'PRIME ACTIVITE', 'CPAM']],
    ['impots',    '',   ['DGFIP', 'TRESOR PUBLIC', 'TRESORERIE', 'IMPOT', 'IMPOTS', 'AMENDE', 'ANTAI', 'FPS', 'SAISIE', 'OPPOSITION', 'HUISSIER', 'COMMISSAIRE DE JUSTICE', 'CONTRAVENTION']],
    ['cash',      '',   ['RETRAIT', 'DAB', 'DISTRIBUTEUR', 'ATM', 'CASH WITHDRAWAL']],
    ['abo',       '',   ['NETFLIX', 'SPOTIFY', 'DISNEY', 'AMAZON PRIME', 'PRIME VIDEO', 'YOUTUBE', 'GOOGLE ONE', 'GOOGLE STORAGE', 'APPLE COM BILL', 'ICLOUD', 'ANTHROPIC', 'CLAUDE', 'OPENAI', 'CHATGPT', 'CANAL', 'DEEZER', 'ADOBE', 'MICROSOFT', 'DROPBOX', 'NOTION', 'GITHUB', 'LINKEDIN', 'DUOLINGO', 'PLAYSTATION', 'XBOX', 'STEAM', 'TWITCH']],
    ['sport',     '',   ['FITNESS PARK', 'BASIC FIT', 'BASICFIT', 'NEONESS', 'KEEP COOL', 'SALLE DE SPORT', 'GYM']],
    ['telecom',   '',   ['FREE', 'FREE MOBILE', 'FREEBOX', 'BOUYGUES', 'B&YOU', 'BYOU', 'ORANGE', 'SFR', 'SOSH', 'LEBARA', 'LYCAMOBILE', 'LA POSTE MOBILE', 'PRIXTEL', 'NRJ MOBILE', 'COREGA']],
    ['energie',   '',   ['EDF', 'ENGIE', 'TOTALENERGIES', 'TOTAL ENERGIES', 'VATTENFALL', 'OHM ENERGIE', 'MINT ENERGIE', 'EAU', 'VEOLIA', 'SUEZ', 'ELECTRICITE', 'GAZ', 'ENERGIE']],
    ['logement',  '',   ['LOYER', 'FONCIA', 'NEXITY', 'ASSURANCE HABITATION', 'HABITATION', 'RESIDENCE', 'BAIL', 'CHARGES LOCATIVES', 'AGENCE IMMOBILIERE', 'SYNDIC']],
    ['resto',     '',   ['UBER EATS', 'UBEREATS', 'DELIVEROO', 'JUST EAT', 'JUSTEAT', 'MCDONALD', 'MCDONALDS', 'MC DONALD', 'MC DONALD S', 'BURGER KING', 'KFC', 'QUICK', 'SUBWAY', 'STARBUCKS', 'DOMINO', 'DOMINOS', 'PIZZA', 'PIZZERIA', 'RESTAURANT', 'RESTO', 'BRASSERIE', 'CAFE', 'BOULANGERIE', 'COJEAN', 'SUSHI', 'TACOS', 'KEBAB', 'SNACK', 'FIVE GUYS', 'COFFEE', 'TRAITEUR', 'CANTINE']],
    ['transport', '',   ['SNCF', 'TGV', 'TGV MAX', 'MAX JEUNE', 'OUIGO', 'INOUI', 'NAVIGO', 'RATP', 'IDFM', 'ILE DE FRANCE MOBILITES', 'UBER', 'BOLT', 'BLABLACAR', 'FLIXBUS', 'AIR FRANCE', 'RYANAIR', 'TRANSAVIA', 'EASYJET', 'LIME', 'DOTT', 'VELIB', 'PEAGE', 'VINCI AUTOROUTES', 'SANEF', 'APRR', 'AUTOROUTE', 'CARBURANT', 'STATION SERVICE', 'ESSO', 'SHELL', 'TOTAL ACCESS', 'PARKING', 'INDIGO', 'SAEMES', 'TRAINLINE']],
    ['courses',   '',   ['CARREFOUR', 'E LECLERC', 'LECLERC', 'INTERMARCHE', 'LIDL', 'AUCHAN', 'MONOPRIX', 'FRANPRIX', 'CASINO', 'ALDI', 'PICARD', 'BIOCOOP', 'NATURALIA', 'SUPER U', 'SYSTEME U', 'U EXPRESS', 'MARCHE U', 'COURSES U', 'GRAND FRAIS', 'NETTO', 'COLRUYT', 'SPAR', 'VIVAL', 'G20', 'CORA', 'LEADER PRICE', 'SUPERMARCHE', 'EPICERIE', 'BOUCHERIE', 'PRIMEUR']],
    ['shopping',  '',   ['AMAZON', 'AMZN', 'ZARA', 'H&M', 'H M', 'HM', 'DECATHLON', 'ACTION', 'NOCIBE', 'SEPHORA', 'FNAC', 'DARTY', 'BOULANGER', 'IKEA', 'LEROY MERLIN', 'CASTORAMA', 'TIKTOK', 'SHEIN', 'TEMU', 'ALIEXPRESS', 'VINTED', 'LEBONCOIN', 'ZALANDO', 'JULES', 'KIABI', 'PRIMARK', 'CDISCOUNT', 'APPLE', 'NIKE', 'ADIDAS', 'GIFI', 'LA REDOUTE', 'CELIO', 'BRICO DEPOT', 'MAISONS DU MONDE']],
    ['sante',     '',   ['PHARMACIE', 'DOCTOLIB', 'MUTUELLE', 'ALAN', 'CPAM', 'DENTISTE', 'OPTIQUE', 'OPTICIEN', 'LABORATOIRE', 'HOPITAL', 'MEDECIN', 'KINE', 'CABINET MEDICAL', 'HARMONIE']],
    ['frais',     '',   ['COTISATION', 'COMMISSION', 'TENUE DE COMPTE', 'FRAIS', 'AGIOS', 'INTERETS', 'ABONNEMENT BANCAIRE', 'SOBRIO', 'REJET']],
    // en dernier : tout virement non reconnu (entre mes comptes, envoyé ou reçu d'une autre personne) est exclu des totaux
    ['virement',  '',   ['VIR', 'VIREMENT', 'VIR INST', 'DEPOT ESPECES', 'VERSEMENT ESPECES', 'REMISE ESPECES', 'DEPOT', 'WISE', 'TRANSFERWISE', 'REVOLUT', 'WESTERN UNION', 'MONEYGRAM', 'REMITLY', 'WORLDREMIT']]
  ];
  const DICT = DICT_SRC.map(([cat, only, kws]) => ({ cat, only, kws: kws.map(compile).filter(Boolean) }));

  // contexte de classement : règles d'Adam (priorité sur le dictionnaire) et noms de mes comptes
  function makeCtx(conf) {
    const rules = ((conf && conf.rules) || []).map(r => ({ ...r, _kw: (r.kw || []).map(compile).filter(Boolean) })).filter(r => r._kw.length);
    const own = ((conf && conf.own) || []).map(compile).filter(Boolean);
    return { rules, own };
  }

  // opération { d, a (signé), n } → { cat, rule }
  function classify(t, ctx) {
    const text = norm(t.n);
    for (const r of ctx.rules) {
      if (r._kw.some(k => hit(text, k))) return { cat: r.cat && CATS[r.cat] ? r.cat : (r.kind === 'in' ? 'rev' : 'autre'), rule: r.id };
    }
    if (ctx.own.some(k => hit(text, k))) return { cat: 'virement', rule: null };
    for (const d of DICT) {
      if (d.only === 'in' && !(t.a > 0)) continue;
      if (d.kws.some(k => hit(text, k))) return { cat: d.cat, rule: null };
    }
    return { cat: t.a > 0 ? 'rev' : 'autre', rule: null };
  }

  const monthShift = (m, n) => {
    const [y, mo] = m.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1 + n, 1)).toISOString().slice(0, 7);
  };
  const monthLabel = m => {
    const [y, mo] = m.split('-').map(Number);
    const s = new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  // état d'une ligne (revenu attendu ou dépense fixe) pour un mois
  function ruleStatus(rule, sum, n, month) {
    const cur = today().slice(0, 7), done = rule.kind === 'in' ? 'Reçu' : 'Payé';
    if (n === 0) {
      if (month > cur) return { k: 'wait', t: 'À venir' };
      if (month === cur) {
        const day = Number(today().slice(8, 10));
        if (rule.day && day < rule.day) return { k: 'wait', t: 'Attendu le ' + rule.day };
        return { k: rule.day ? 'late' : 'wait', t: 'Pas encore vu' };
      }
      return { k: 'miss', t: 'Pas vu' };
    }
    if (rule.expected > 0) {
      const diff = r2(sum - rule.expected);
      if (Math.abs(diff) <= Math.max(1, rule.expected * 0.05)) return { k: 'ok', t: done };
      return { k: 'diff', t: (diff > 0 ? '+' : '−') + Math.abs(diff).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' € vs prévu', diff };
    }
    return { k: 'ok', t: done };
  }

  // totaux d'un mois : entrées, dépenses par catégorie, lignes fixes (virements exclus)
  function summarize(rows, month, ctx) {
    const sel = rows.filter(r => r.d.slice(0, 7) === month);
    const byCat = {}, ruleSum = {};
    let inc = 0, exp = 0, trfIn = 0, trfOut = 0;
    const ruleById = new Map(ctx.rules.map(r => [r.id, r]));
    sel.forEach(r => {
      const kind = CATS[r.cat].kind;
      if (kind === 'in') { byCat[r.cat] = (byCat[r.cat] || 0) + r.a; inc += r.a; }
      else if (kind === 'out') { byCat[r.cat] = (byCat[r.cat] || 0) - r.a; exp -= r.a; }
      else if (r.a > 0) trfIn += r.a; else trfOut -= r.a;
      if (r.rule && ruleById.has(r.rule)) {
        const s = ruleSum[r.rule] || (ruleSum[r.rule] = { sum: 0, n: 0 });
        s.sum += ruleById.get(r.rule).kind === 'in' ? r.a : -r.a;
        s.n++;
      }
    });
    Object.keys(byCat).forEach(k => { byCat[k] = r2(byCat[k]); });
    const rules = ctx.rules.map(rule => {
      const s = ruleSum[rule.id] || { sum: 0, n: 0 };
      return { rule, sum: r2(s.sum), n: s.n, status: ruleStatus(rule, r2(s.sum), s.n, month) };
    });
    const fixedOut = rules.filter(x => x.rule.kind === 'out');
    return {
      month, rows: sel, byCat, rules,
      inc: r2(inc), exp: r2(exp), rest: r2(inc - exp), trfIn: r2(trfIn), trfOut: r2(trfOut),
      fixedPaid: r2(fixedOut.reduce((s, x) => s + x.sum, 0)),
      fixedExpected: r2(fixedOut.reduce((s, x) => s + (x.rule.expected || 0), 0))
    };
  }

  // ── Détection des opérations qui reviennent chaque mois (à proposer comme lignes fixes) ──
  const STOP = new Set(['PRLV', 'PRELEVEMENT', 'SEPA', 'CARTE', 'CB', 'VIR', 'VIREMENT', 'PAIEMENT', 'PAR', 'DE', 'DU', 'DES', 'LE', 'LA', 'LES', 'ET', 'EN',
    'AU', 'AUX', 'ECH', 'REF', 'REFERENCE', 'MANDAT', 'NUM', 'NO', 'FACTURE', 'FACT', 'COMPTE', 'DATE', 'INST', 'RECU', 'EMIS', 'MOTIF', 'ID', 'IDENTIFIANT', 'CREANCIER']);
  function recKey(n) {
    const cp = String(n || '').split('|')[0].trim() || String(n || '');
    return norm(cp).split(' ').filter(w => w.length > 1 && !/\d/.test(w) && !STOP.has(w)).slice(0, 3).join(' ');
  }
  const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const titleCase = s => s.toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());

  function recurring(rows) {
    const cutoff = monthShift(today().slice(0, 7), -9);
    const groups = new Map();
    rows.forEach(r => {
      if (r.rule || r.d.slice(0, 7) < cutoff) return;
      if (r.cat === 'virement' && !(r.a >= 600)) return;      // un virement n'est proposé que s'il ressemble à un salaire
      const k = recKey(r.n);
      if (!k) return;
      const id = (r.a > 0 ? '+' : '-') + k;
      (groups.get(id) || groups.set(id, { key: k, sign: r.a > 0 ? 1 : -1, items: [] }).get(id)).items.push(r);
    });
    const out = [];
    groups.forEach(g => {
      const months = new Set(g.items.map(x => x.d.slice(0, 7)));
      if (months.size < 3 || g.items.length / months.size > 1.6) return;
      const abs = g.items.map(x => Math.abs(x.a)), med = median(abs);
      if (abs.filter(v => Math.abs(v - med) <= med * 0.12).length / abs.length < 0.6) return;
      const kwOk = g.items.every(x => hit(norm(x.n), compile(g.key)));
      const kw = kwOk ? g.key : g.key.split(' ')[0];
      const latest = g.items.reduce((m, x) => (x.d > m.d ? x : m));
      const cat = g.sign > 0 ? (med >= 800 ? 'salaire' : 'rev') : (latest.cat === 'virement' ? 'autre' : latest.cat);
      out.push({ key: g.key, label: titleCase(g.key), kind: g.sign > 0 ? 'in' : 'out', cat, kw, median: r2(med), months: months.size, last: latest.d });
    });
    return out.sort((a, b) => b.months - a.months || b.median - a.median).slice(0, 8);
  }

  return { CATS, norm, compile, hit, makeCtx, classify, summarize, ruleStatus, recKey, recurring, shift: monthShift, monthLabel, titleCase, today, setToday, r2 };
})();

// ── Écran ──
let finAcc = [];            // comptes avec leurs opérations (réponse du serveur)
let finTx = [];             // opérations en euros, toutes banques confondues
let finForeign = 0;         // opérations dans une autre devise (non comptées)
let finTxVer = 0, finRowsKey = '', finRowsMemo = [];
let finMonthSel = '', finCat = '', finEditId = null, finLoading = false, finLoadedAt = 0, finAutoAt = 0, finMsg = '', finShown = [], finResentAt = '';

function finClear() {
  finAcc = []; finTx = []; finForeign = 0; finTxVer++; finRowsKey = ''; finRowsMemo = [];
  finLoadedAt = 0; finMsg = ''; finCat = ''; finEditId = null; finShown = [];
  ['finNotice', 'finKpis', 'finCats', 'finFixInList', 'finFixOutList', 'finFixInTotal', 'finFixOutTotal', 'finTotals', 'finSuggest', 'finTrend', 'finTxList', 'finCover'].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = ''; });
}

// Règles d'Adam : la version la plus récente l'emporte (le stockage du serveur peut être en retard d'une minute)
function finConf() {
  const server = (((adamData || {}).settings || {}).fin) || null;
  let local = null;
  try { local = JSON.parse(adamRead('kanga_adam_fin') || 'null'); } catch (e) { /* illisible */ }
  if (local && local.updatedAt && (!server || !server.updatedAt || local.updatedAt > server.updatedAt)) {
    if (Date.now() - Date.parse(local.updatedAt) > 2 * 60 * 1000 && finResentAt !== local.updatedAt) {
      finResentAt = local.updatedAt;
      adamApi('/settings', { fin: local }).catch(() => {});   // le serveur ne l'a toujours pas : on la lui renvoie
    }
    return local;
  }
  if (server && server.updatedAt) adamStore('kanga_adam_fin', JSON.stringify(server));
  return server || { rules: [], own: [] };
}
async function finSaveConf(conf, okMsg) {
  const saved = { rules: conf.rules || [], own: conf.own || [], updatedAt: new Date().toISOString() };
  adamStore('kanga_adam_fin', JSON.stringify(saved));          // gardé tout de suite sur l'appareil
  try {
    const res = await adamApi('/settings', { fin: saved });
    if (!res.banks) toast('Mettez à jour le code du serveur Cloudflare pour enregistrer ces lignes', 'err');
    else { if (adamData) adamData.settings = res.settings || adamData.settings; toast(okMsg, 'ok'); }
  } catch (e) { if (e.message !== 'refusé') toast('Gardé sur cet appareil seulement : ' + e.message, 'err'); }
  finPaint();
}

// ── Chargement des opérations ──
function finRebuild() {
  finTx = []; finForeign = 0;
  finAcc.forEach(a => (a.items || []).forEach(t => {
    if ((t.c || a.currency || 'EUR') !== 'EUR') { finForeign++; return; }
    finTx.push({ d: t.d, a: t.a, n: t.n || '', acc: a.bank + (a.iban ? ' ' + a.iban : '') });
  }));
  finTx.sort((x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : 0));
  finTxVer++;
}
async function finLoad(refresh, auto) {
  if (!adamOpen || finLoading) return;
  finLoading = true; finBusy(true);
  try {
    let accs;
    if (refresh) {
      const map = new Map(finAcc.map(a => [a.uid, a]));
      let outdated = false, failed = 0;
      for (const b of ((adamData && adamData.banks) || [])) {
        try {
          const r = await adamApi('/transactions?refresh=1&key=' + encodeURIComponent(b.key));   // une banque par appel
          if (!Array.isArray(r.accounts)) { outdated = true; break; }
          r.accounts.forEach(a => map.set(a.uid, a));
        } catch (e) { if (e.message === 'refusé') return; failed++; }
      }
      if (outdated) throw new Error('OUTDATED');
      accs = [...map.values()];
      if (!auto) {
        const bad = accs.filter(a => a.error).length;
        toast(failed || bad ? `Opérations lues, ${failed + bad} compte(s) en erreur (voir « Données lues par compte »)` : 'Opérations à jour', failed || bad ? 'err' : 'ok');
      }
    } else {
      const r = await adamApi('/transactions');
      if (!Array.isArray(r.accounts)) throw new Error('OUTDATED');
      accs = r.accounts;
    }
    finAcc = accs; finLoadedAt = Date.now(); finMsg = '';
    finRebuild();
  } catch (e) {
    if (e.message === 'OUTDATED') finMsg = 'outdated';
    else if (e.message !== 'refusé') finMsg = 'Lecture impossible : ' + e.message;
  } finally { finLoading = false; finBusy(false); finPaint(); }
}
function finBusy(on) {
  const b = document.getElementById('finSyncBtn');
  if (b) { b.disabled = on; b.querySelector('span').textContent = on ? 'Lecture…' : 'Lire les opérations'; }
}
// À l'ouverture de l'Espace Adam : on charge ce que le serveur a, puis on relit si c'est ancien (plus de 6 h)
function finEnsure() {
  if (!adamOpen || finLoading) return;
  if (!((adamData && adamData.banks) || []).length) { finPaint(); return; }
  if (finLoadedAt && Date.now() - finLoadedAt < 5 * 60 * 1000) return;
  finLoad(false, true).then(() => {
    if (!finLoadedAt || finMsg || Date.now() - finAutoAt < 30 * 60 * 1000) return;
    if (finAcc.some(a => !a.tried || Date.now() - Date.parse(a.tried) > 6 * 3600 * 1000)) { finAutoAt = Date.now(); finLoad(true, true); }
  });
}

// ── Affichage ──
function finRowsFor(ctx, conf) {
  const key = finTxVer + '|' + JSON.stringify([conf.rules, conf.own]);
  if (key !== finRowsKey) {
    finRowsKey = key;
    finRowsMemo = finTx.map(t => { const c = FIN.classify(t, ctx); return { ...t, cat: c.cat, rule: c.rule }; });
  }
  return finRowsMemo;
}
function finMonth(delta) {
  finMonthSel = delta === 0 ? FIN.today().slice(0, 7) : FIN.shift(finMonthSel || FIN.today().slice(0, 7), delta);
  finPaint();
}
function finSetCat(c) { finCat = finCat === c ? '' : c; document.getElementById('finTxBox').open = !!finCat; finPaintTx(); finPaintCatsActive(); }
function finAgo(iso) { return iso ? adamAgo(iso) : 'jamais'; }
const finMoney = v => fmtEuro(v);
function finErrText(e) {
  if (/\b(401|403)\b|consent|scope|access|forbidden/i.test(e)) return 'Cet accord ne donne pas accès aux opérations : utilisez « Renouveler l\'accès » pour cette banque.';
  if (/Error interacting with ASPSP|ASPSP|\b5\d\d\b/.test(e)) return 'La banque ne répond pas à Enable Banking pour ce compte.';
  return e;
}

function finPaint() {
  const root = document.getElementById('finPanel');
  if (!root || !adamOpen) return;
  const conf = finConf(), ctx = FIN.makeCtx(conf), rows = finRowsFor(ctx, conf);
  if (!finMonthSel) finMonthSel = FIN.today().slice(0, 7);
  document.getElementById('finMonthLbl').textContent = FIN.monthLabel(finMonthSel);
  const m = FIN.summarize(rows, finMonthSel, ctx);

  finPaintNotice(rows);
  // chiffres du mois
  const tile = (label, v, sub, cls) => `<div class="aa-kpi"><span>${label}</span><b class="adam-money ${cls || ''}">${finMoney(v)}</b><small>${sub || '&nbsp;'}</small></div>`;
  const sal = (m.byCat.salaire || 0) + (m.byCat.aide || 0);
  const rate = m.inc > 0 ? Math.round(m.rest / m.inc * 100) : null;
  document.getElementById('finKpis').innerHTML =
    tile('Entrées', m.inc, `dont salaire et aides ${finMoney(sal)}`, 'val-pos') +
    tile('Dépenses', m.exp, `dont fixes ${finMoney(m.fixedPaid)}`) +
    tile('Reste du mois', m.rest, rate === null ? 'aucune entrée vue' : `${rate} % des entrées`, m.rest < 0 ? 'val-neg' : 'val-pos') +
    tile('Fixes par mois', m.fixedExpected, m.fixedExpected ? `${finMoney(m.fixedPaid)} déjà payés` : 'ajoutez vos lignes fixes');

  // où part l'argent
  const outs = Object.entries(m.byCat).filter(([c, v]) => FIN.CATS[c].kind === 'out' && Math.abs(v) >= 0.005).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...outs.map(([, v]) => Math.abs(v)), 1);
  document.getElementById('finCatNote').textContent = m.exp ? `${m.rows.length} opérations` : '';
  document.getElementById('finCats').innerHTML = outs.length ? outs.map(([c, v]) => `
      <div class="fin-cat${finCat === c ? ' on' : ''}" data-c="${c}" onclick="finSetCat('${c}')" title="Voir les opérations">
        <span class="fin-dot" style="background:${FIN.CATS[c].color}"></span>
        <span class="fin-cat-name">${esc(FIN.CATS[c].label)}</span>
        <span class="fin-track"><i style="width:${Math.max(2, Math.abs(v) / max * 100).toFixed(1)}%;background:${FIN.CATS[c].color}"></i></span>
        <b class="adam-money">${finMoney(v)}</b>
        <small>${m.exp > 0 ? Math.round(v / m.exp * 100) : 0} %</small>
      </div>`).join('') +
    ((m.trfIn || m.trfOut) ? `<div class="fin-trf">Virements et dépôts exclus : <b class="adam-money">+${finMoney(m.trfIn)}</b> / <b class="adam-money">−${finMoney(m.trfOut)}</b>
        <a href="#" onclick="finSetCat('virement');return false">voir</a></div>` : '')
    : '<div class="a-empty">Aucune dépense lue pour ce mois.</div>';

  finPaintFixed(m);
  finPaintSuggest(rows);
  finPaintTrend(rows, ctx);
  finPaintTx(m);
  finPaintCover();
  const ownEl = document.getElementById('finOwn');
  if (ownEl && document.activeElement !== ownEl) ownEl.value = (conf.own || []).join(', ');
  finKindChange(true);
}
function finPaintCatsActive() {
  document.querySelectorAll('#finCats .fin-cat').forEach(el => el.classList.toggle('on', el.dataset.c === finCat));
}

function finPaintNotice(rows) {
  const el = document.getElementById('finNotice');
  const banks = (adamData && adamData.banks) || [];
  const msgs = [];
  const note = (cls, ic, html) => msgs.push(`<div class="adam-notice ${cls}">${svgIc(ic)}<span>${html}</span></div>`);
  if (!banks.length) note('info', 'alert', 'Reliez d\'abord une banque (en bas de la page) : les opérations viennent de vos comptes.');
  else if (finMsg === 'outdated') note('warn', 'alert', 'Le serveur Cloudflare ne sait pas encore lire les opérations : copiez le nouveau <b>worker/kanga-banques.js</b> dans Cloudflare puis « Deploy ».');
  else if (finMsg) note('warn', 'alert', esc(finMsg));
  else if (finLoadedAt && !finAcc.some(a => a.count)) {
    const errs = finAcc.filter(a => a.error);
    note('info', 'restore', errs.length ? 'Aucune opération lue pour l\'instant : voir les erreurs dans « Données lues par compte ».' : 'Aucune opération lue pour l\'instant. Cliquez sur « Lire les opérations » (la première lecture peut prendre quelques secondes).');
  }
  if (finForeign) note('info', 'alert', `${finForeign} opération${finForeign > 1 ? 's' : ''} dans une autre devise que l'euro ne ${finForeign > 1 ? 'sont' : 'est'} pas comptée${finForeign > 1 ? 's' : ''}.`);
  el.innerHTML = msgs.join('');
}

// Totaux mensuels d'une liste de montants : dépenses, entrées, reste (par mois et par an)
function finTotalsHtml(out, inc, nOut, nIn, extra) {
  const row = (cls, label, sub, v, vcls) => `<div class="fin-tot ${cls}"><span>${label}${sub ? `<small>${sub}</small>` : ''}</span><b class="adam-money ${vcls || ''}">${finMoney(v)}</b></div>`;
  const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
  return '<div class="fin-totals">' +
    (nOut ? row('', 'Dépenses par mois', plural(nOut, 'ligne') + ' · ≈ ' + finMoney(FIN.r2(out * 12)) + ' par an', out) : '') +
    (nIn ? row('', 'Entrées par mois', plural(nIn, 'ligne'), inc, 'val-pos') : '') +
    (nOut && nIn ? row('fin-tot-net', 'Reste après ces lignes', 'entrées − dépenses', FIN.r2(inc - out), inc - out < 0 ? 'val-neg' : 'val-pos') : '') +
    (extra ? `<p class="fin-tot-note">${extra}</p>` : '') + '</div>';
}

// ── Section « Mes entrées et sorties fixes » : deux listes (entrées / sorties) avec montant modifiable ──
function finPaintFixed(m) {
  const inList = document.getElementById('finFixInList'), outList = document.getElementById('finFixOutList');
  if (!inList || !outList) return;
  const by = k => m.rules.filter(x => x.rule.kind === k);
  const sum = list => FIN.r2(list.reduce((s, x) => s + (x.rule.expected || 0), 0));
  const ins = by('in'), outs = by('out');
  const cls = { ok: 'ok', diff: 'diff', late: 'late', miss: 'late', wait: 'wait' };
  const row = x => {
    const r = x.rule;
    return `<div class="fix-row">
      <div class="fin-rule-main"><b>${esc(r.label)}</b><small>${esc((FIN.CATS[r.cat] || {}).label || '')}${r.day ? ' · le ' + r.day : ''} · ${esc(r.kw.join(', '))}${x.n ? ' · ce mois : ' + finMoney(x.sum) : ''}</small></div>
      <label class="fix-amt"><input type="number" step="0.01" min="0" inputmode="decimal" value="${r.expected || ''}" placeholder="0,00" aria-label="Montant prévu : ${esc(r.label)}" onchange="finSetAmount('${esc(r.id)}', this.value)"><span>€</span></label>
      <span class="fin-st ${cls[x.status.k]}">${esc(x.status.t)}${x.n > 1 ? ' ×' + x.n : ''}</span>
      <button class="act-btn" onclick="finEditRule('${esc(r.id)}')" title="Modifier (catégorie, jour, mots)">${svgIc('edit')}</button>
      <button class="act-btn act-del" onclick="finDeleteRule('${esc(r.id)}')" title="Supprimer">${svgIc('trash')}</button>
    </div>`;
  };
  // pendant qu'on tape un montant, on ne refait pas les listes (sinon le curseur saute)
  const ae = document.activeElement;
  if (!(ae && ae.tagName === 'INPUT' && ae.closest('.fix-list'))) {
    inList.innerHTML = ins.length ? ins.map(row).join('') : '<div class="a-empty">Aucune entrée fixe : ajoutez votre salaire ou une autre entrée régulière.</div>';
    outList.innerHTML = outs.length ? outs.map(row).join('') : '<div class="a-empty">Aucune sortie fixe : ajoutez vos abonnements, forfaits, envois réguliers… ou utilisez les propositions ci-dessous.</div>';
  }
  const head = (list, n) => n ? `<b class="adam-money">${finMoney(sum(list))}</b> <small>par mois</small>` : '';
  document.getElementById('finFixInTotal').innerHTML = head(ins, ins.length);
  document.getElementById('finFixOutTotal').innerHTML = head(outs, outs.length);
  const mo = document.getElementById('finFixMonth');
  if (mo) mo.textContent = `Statut affiché : ${FIN.monthLabel(finMonthSel)} (changez de mois dans « Mes finances »).`;
  const noAmt = m.rules.filter(x => !x.rule.expected).length;
  document.getElementById('finTotals').innerHTML = (ins.length || outs.length)
    ? finTotalsHtml(sum(outs), sum(ins), outs.length, ins.length,
      noAmt ? `${noAmt} ligne${noAmt > 1 ? 's' : ''} sans montant : non comptée${noAmt > 1 ? 's' : ''} dans ces totaux.` : '')
    : '';
}

// catégorie devinée d'après le nom (Netflix → Abonnements…) ; une entrée de 800 € ou plus = salaire
function finGuessCat(kind, text, amount) {
  const c = FIN.classify({ d: '', a: kind === 'in' ? 1 : -1, n: text }, { rules: [], own: [] }).cat;
  if (FIN.CATS[c] && FIN.CATS[c].kind === kind) return kind === 'in' && c === 'rev' && amount >= 800 ? 'salaire' : c;
  return kind === 'in' ? (amount >= 800 ? 'salaire' : 'rev') : 'autre';
}
const finNum = v => FIN.r2(Math.max(0, parseFloat(String(v == null ? '' : v).replace(',', '.')) || 0));

// Ajout rapide : nom + montant (+ mot du relevé, sinon le nom sert de mot)
async function finQuickAdd(e, kind) {
  e.preventDefault();
  const sfx = kind === 'in' ? 'In' : 'Out';
  const nameEl = document.getElementById('finQName' + sfx), amtEl = document.getElementById('finQAmt' + sfx), kwEl = document.getElementById('finQKw' + sfx);
  const label = nameEl.value.trim().slice(0, 60);
  if (!label) { toast('Donnez un nom à la ligne', 'err'); nameEl.focus(); return false; }
  const amt = finNum(amtEl.value);
  const kw = (kwEl.value.trim() ? kwEl.value.split(/[,;\n]/).map(s => s.trim().slice(0, 40)).filter(Boolean).slice(0, 8) : [FIN.recKey(label) || FIN.norm(label)]).filter(Boolean);
  if (!kw.length) { toast('Indiquez un mot du relevé (lettres)', 'err'); kwEl.focus(); return false; }
  const conf = finConf(), rules = (conf.rules || []).slice();
  if (rules.length >= 80) { toast('80 lignes au maximum', 'err'); return false; }
  rules.push({ id: genId(), label, kw, kind, cat: finGuessCat(kind, kw[0], amt), expected: amt, day: 0 });
  nameEl.value = ''; amtEl.value = ''; kwEl.value = '';
  await finSaveConf({ rules, own: conf.own }, `« ${label} » ajouté`);
  nameEl.focus();
  return false;
}

// Changer le montant prévu d'une ligne, directement dans sa case
function finSetAmount(id, raw) {
  const conf = finConf(), rules = (conf.rules || []).slice();
  const i = rules.findIndex(r => r.id === id);
  if (i < 0) return;
  const v = finNum(raw);
  if (v === (rules[i].expected || 0)) return;
  rules[i] = { ...rules[i], expected: v };
  finSaveConf({ rules, own: conf.own }, `« ${rules[i].label} » : ${finMoney(v)} par mois`);
}

function finPaintSuggest(rows) {
  const el = document.getElementById('finSuggest');
  const sug = FIN.recurring(rows);
  window._finSug = sug;
  if (!sug.length) { el.innerHTML = ''; return; }
  const outs = sug.filter(s => s.kind === 'out'), ins = sug.filter(s => s.kind === 'in');
  const sum = list => FIN.r2(list.reduce((s, x) => s + x.median, 0));
  el.innerHTML = `<div class="fin-sub fin-sug-head"><span>Propositions <small>opérations qui reviennent chaque mois : le montant se change après l'ajout</small></span>` +
    (sug.length > 1 ? `<button class="btn btn-sm btn-primary" onclick="finAddSuggestions()">${svgIc('plus')}Tout ajouter</button>` : '') + `</div>` + sug.map((s, i) => `
    <div class="fin-sug">
      <div class="fin-rule-main"><b>${esc(s.label)}</b><small>${s.kind === 'in' ? 'Entrée' : 'Dépense'} · environ ${finMoney(s.median)} · ${s.months} mois · dernière le ${s.last.slice(8)}/${s.last.slice(5, 7)}</small></div>
      <button class="btn btn-sm" onclick="finAddSuggestions(${i})">${svgIc('plus')}Ajouter</button>
    </div>`).join('') +
    `<div class="fin-sub fin-sub-tot">Total des propositions <small>si vous les gardez toutes</small></div>` +
    finTotalsHtml(sum(outs), sum(ins), outs.length, ins.length, '');
}

// Ajoute une proposition (ou toutes) comme ligne fixe, avec le montant constaté ; on le corrige ensuite dans la case
async function finAddSuggestions(i) {
  const all = window._finSug || [];
  const list = i === undefined ? all : [all[i]].filter(Boolean);
  const conf = finConf(), rules = (conf.rules || []).slice();
  let n = 0;
  list.forEach(s => {
    if (rules.length >= 80 || rules.some(r => r.kind === s.kind && (r.kw || []).some(k => FIN.norm(k) === FIN.norm(s.kw)))) return;
    rules.push({ id: genId(), label: s.label, kw: [s.kw], kind: s.kind, cat: s.cat, expected: s.median, day: 0 });
    n++;
  });
  if (!n) { toast('Rien à ajouter', 'err'); return; }
  await finSaveConf({ rules, own: conf.own }, n > 1 ? `${n} lignes ajoutées` : `« ${list[0].label} » ajouté`);
}

function finPaintTrend(rows, ctx) {
  const list = [];
  for (let k = 5; k >= 0; k--) list.push(FIN.summarize(rows, FIN.shift(finMonthSel, -k), ctx));
  const any = list.some(s => s.rows.length);
  document.getElementById('finTrend').innerHTML = any ? `<div class="table-scroll"><table class="fin-trend"><thead><tr><th>Mois</th><th>Entrées</th><th>Dépenses</th><th>Reste</th></tr></thead><tbody>` +
    list.map(s => `<tr class="${s.month === finMonthSel ? 'on' : ''}" onclick="finMonthSel='${s.month}';finPaint()"><td>${esc(FIN.monthLabel(s.month))}${s.rows.length ? '' : ' <small>(rien lu)</small>'}</td>
      <td class="adam-money">${finMoney(s.inc)}</td><td class="adam-money">${finMoney(s.exp)}</td><td class="adam-money ${s.rest < 0 ? 'val-neg' : 'val-pos'}">${finMoney(s.rest)}</td></tr>`).join('') + '</tbody></table></div>'
    : '<div class="a-empty">Pas encore d\'opérations sur ces mois.</div>';
}

function finPaintTx(m) {
  if (!m) { const conf = finConf(), ctx = FIN.makeCtx(conf); m = FIN.summarize(finRowsFor(ctx, conf), finMonthSel, ctx); }
  const q = FIN.norm((document.getElementById('finSearch') || {}).value || '');
  finShown = m.rows.filter(r => (!finCat || r.cat === finCat) && (!q || FIN.norm(r.n + ' ' + r.acc).includes(q)));
  document.getElementById('finTxCount').textContent = `(${m.rows.length})`;
  document.getElementById('finCatFilter').innerHTML = finCat
    ? `<button class="btn btn-sm btn-ghost" onclick="finSetCat('${finCat}')">${esc(FIN.CATS[finCat].label)} ${svgIc('x')}</button>` : '';
  const shown = finShown.slice(0, 200);
  document.getElementById('finTxList').innerHTML = shown.length ? shown.map((r, i) => `
    <div class="fin-tx">
      <span class="fin-tx-d">${r.d.slice(8)}/${r.d.slice(5, 7)}</span>
      <span class="fin-tx-n" title="${esc(r.n)}">${esc(r.n) || '—'}<small>${esc(r.acc)}</small></span>
      <span class="fin-chip" style="--c:${FIN.CATS[r.cat].color}">${esc(FIN.CATS[r.cat].label)}</span>
      <b class="adam-money ${r.a < 0 ? '' : 'val-pos'}">${finMoney(r.a)}</b>
      <button class="act-btn" onclick="finRuleFromTx(${i})" title="Créer une ligne à partir de cette opération">${svgIc('plus')}</button>
    </div>`).join('') + (finShown.length > 200 ? `<div class="hint">${finShown.length - 200} autres : affinez avec la recherche.</div>` : '')
    : '<div class="a-empty">Aucune opération.</div>';
}

function finPaintCover() {
  document.getElementById('finCover').innerHTML = finAcc.length ? finAcc.map(a => {
    const first = (a.items || []).reduce((mn, t) => (!mn || t.d < mn ? t.d : mn), '');
    return `<div class="fin-cov">
      <div class="fin-rule-main"><b>${esc(a.bank)} ${esc(a.iban || '')}</b>
        <small>${a.count ? `${a.count} opérations${first ? ' depuis le ' + first.slice(8) + '/' + first.slice(5, 7) + '/' + first.slice(0, 4) : ''}` : 'aucune opération lue'} · lu ${finAgo(a.at)}${a.truncated ? ' · historique tronqué' : ''}</small>
        ${a.error ? `<small class="adam-err${a.count ? ' soft' : ''}">${svgIc('alert')}${esc(finErrText(a.error))}</small><small class="adam-tech">Détail : ${esc(a.error)}</small>` : ''}</div>
    </div>`;
  }).join('') : '<div class="a-empty">Rien de lu pour l\'instant.</div>';
}

// ── Lignes fixes : formulaire ──
function finKindChange(keep) {
  const kind = document.getElementById('finRuleKind').value, sel = document.getElementById('finRuleCat');
  const cur = sel.value;
  const opts = Object.entries(FIN.CATS).filter(([, c]) => c.kind === kind);
  if (keep && sel.dataset.kind === kind) return;
  sel.dataset.kind = kind;
  sel.innerHTML = opts.map(([id, c]) => `<option value="${id}">${esc(c.label)}</option>`).join('');
  if (keep && opts.some(([id]) => id === cur)) sel.value = cur;
}
function finFormFill(o) {
  const kind = o.kind === 'in' ? 'in' : 'out';
  document.getElementById('finRuleKind').value = kind;
  document.getElementById('finRuleCat').dataset.kind = '';
  finKindChange(false);
  if (o.cat && FIN.CATS[o.cat] && FIN.CATS[o.cat].kind === kind) document.getElementById('finRuleCat').value = o.cat;
  document.getElementById('finRuleLabel').value = o.label || '';
  document.getElementById('finRuleKw').value = (o.kw || []).join(', ');
  document.getElementById('finRuleAmt').value = o.expected || '';
  document.getElementById('finRuleDay').value = o.day || '';
  const box = document.getElementById('finRuleBox');
  box.open = true;
  box.scrollIntoView({ behavior: 'smooth', block: 'center' });
  document.getElementById('finRuleLabel').focus();
}
function finEditRule(id) {
  const r = (finConf().rules || []).find(x => x.id === id);
  if (!r) return;
  finEditId = id;
  finFormFill(r);
  document.querySelector('#finRuleBtn span').textContent = 'Mettre à jour';
  document.getElementById('finRuleCancel').style.display = '';
}
function finCancelEdit() {
  finEditId = null;
  ['finRuleLabel', 'finRuleKw', 'finRuleAmt', 'finRuleDay'].forEach(id => { document.getElementById(id).value = ''; });
  document.querySelector('#finRuleBtn span').textContent = 'Ajouter';
  document.getElementById('finRuleCancel').style.display = 'none';
}
async function finRuleSubmit(e) {
  e.preventDefault();
  const label = document.getElementById('finRuleLabel').value.trim();
  const kw = document.getElementById('finRuleKw').value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
  if (!label) { toast('Donnez un nom à la ligne', 'err'); return false; }
  if (!kw.length) { toast('Indiquez au moins un mot du libellé bancaire (ex. FREE MOBILE)', 'err'); return false; }
  const rule = {
    id: finEditId || genId(), label, kw,
    kind: document.getElementById('finRuleKind').value === 'in' ? 'in' : 'out',
    cat: document.getElementById('finRuleCat').value,
    expected: Math.max(0, parseFloat(document.getElementById('finRuleAmt').value) || 0),
    day: Math.min(31, Math.max(0, parseInt(document.getElementById('finRuleDay').value, 10) || 0))
  };
  const conf = finConf();
  const rules = (conf.rules || []).slice();
  const i = rules.findIndex(r => r.id === rule.id);
  if (i >= 0) rules[i] = rule; else rules.push(rule);
  const btn = document.getElementById('finRuleBtn');
  btn.disabled = true;
  try { await finSaveConf({ rules, own: conf.own }, i >= 0 ? `« ${label} » mis à jour` : `« ${label} » ajouté`); finCancelEdit(); }
  finally { btn.disabled = false; }
  return false;
}
function finDeleteRule(id) {
  const conf = finConf(), r = (conf.rules || []).find(x => x.id === id);
  if (!r || !confirm(`Supprimer « ${r.label} » ?`)) return;
  if (finEditId === id) finCancelEdit();
  finSaveConf({ rules: conf.rules.filter(x => x.id !== id), own: conf.own }, `« ${r.label} » supprimé`);
}
function finRuleFromTx(i) {
  const t = finShown[i];
  if (!t) return;
  const key = FIN.recKey(t.n) || FIN.norm(t.n).split(' ').slice(0, 2).join(' ');
  finEditId = null;
  document.querySelector('#finRuleBtn span').textContent = 'Ajouter';
  document.getElementById('finRuleCancel').style.display = '';
  finFormFill({ label: FIN.titleCase(key), kind: t.a > 0 ? 'in' : 'out', cat: t.cat, kw: [key], expected: Math.abs(t.a) });
}
// Noms qui apparaissent sur mes virements entre mes comptes : ces opérations sont exclues des totaux
function finSaveOwn(e) {
  e.preventDefault();
  const own = document.getElementById('finOwn').value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean).slice(0, 10);
  finSaveConf({ rules: finConf().rules, own }, 'Noms enregistrés');
  return false;
}

// ── Section ajoutée au dossier de l'assistant IA : seulement des totaux par catégorie, jamais les libellés des opérations ──
function finDossierSection() {
  if (getWho() !== 'Adam' || !adamOpen || !finTx.length) return '';
  const conf = finConf(), ctx = FIN.makeCtx(conf), rows = finRowsFor(ctx, conf);
  const cur = FIN.today().slice(0, 7);
  const L = ['', '## Finances perso (opérations lues par le serveur bancaire ; totaux par catégorie ; virements entre comptes et envois à des tiers exclus ; visible parce que l\'Espace Adam est déverrouillé)',
    'mois;catégorie;sens;montant_eur'];
  for (let k = 5; k >= 0; k--) {
    const mo = FIN.shift(cur, -k), s = FIN.summarize(rows, mo, ctx);
    Object.entries(s.byCat).forEach(([c, v]) => {
      if (Math.abs(v) >= 0.005) L.push([mo, FIN.CATS[c].label, FIN.CATS[c].kind === 'in' ? 'entrée' : 'dépense', v.toFixed(2)].join(';'));
    });
  }
  const s = FIN.summarize(rows, cur, ctx);
  L.push('', 'Revenus attendus et dépenses fixes, mois en cours', 'libellé;type;prévu;constaté;statut');
  s.rules.forEach(x => L.push([x.rule.label, x.rule.kind === 'in' ? 'entrée' : 'dépense', x.rule.expected || '', x.sum.toFixed(2), x.status.t].map(aiCell).join(';')));
  if (!s.rules.length) L.push('(aucune ligne définie)');
  return L.join('\n');
}
