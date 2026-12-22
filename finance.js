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
    ['virement',  '',   ['VIR', 'VIREMENT', 'VIR INST', 'DEPOT ESPECES', 'VERSEMENT ESPECES', 'REMISE ESPECES', 'DEPOT', 'WISE', 'TRANSFERWISE', 'REVOLUT', 'WESTERN UNION', 'MONEYGRAM', 'REMITLY', 'WORLDREMIT',
      'TRANSFER', 'TRANSFERT', 'MONEY TRANSFER', 'SENT MONEY', 'MONEY SENT', 'ENVOI D ARGENT', 'ENVOI ARGENT', 'SEPA CREDIT TRANSFER', 'INSTANT TRANSFER', 'OUTGOING TRANSFER', 'INCOMING TRANSFER']]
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
    const byCat = {}, ruleSum = {}, varCat = {};
    let inc = 0, exp = 0, trfIn = 0, trfOut = 0;
    const ruleById = new Map(ctx.rules.map(r => [r.id, r]));
    sel.forEach(r => {
      const kind = CATS[r.cat].kind;
      if (kind === 'in') { byCat[r.cat] = (byCat[r.cat] || 0) + r.a; inc += r.a; }
      else if (kind === 'out') {
        byCat[r.cat] = (byCat[r.cat] || 0) - r.a; exp -= r.a;
        if (!(r.rule && ruleById.has(r.rule))) varCat[r.cat] = (varCat[r.cat] || 0) - r.a;   // dépense hors lignes fixes
      }
      else if (r.a > 0) trfIn += r.a; else trfOut -= r.a;
      if (r.rule && ruleById.has(r.rule)) {
        const s = ruleSum[r.rule] || (ruleSum[r.rule] = { sum: 0, n: 0 });
        s.sum += ruleById.get(r.rule).kind === 'in' ? r.a : -r.a;
        s.n++;
      }
    });
    Object.keys(byCat).forEach(k => { byCat[k] = r2(byCat[k]); });
    Object.keys(varCat).forEach(k => { varCat[k] = r2(varCat[k]); });
    const varExp = r2(Object.values(varCat).reduce((s, v) => s + v, 0));
    const rules = ctx.rules.map(rule => {
      const s = ruleSum[rule.id] || { sum: 0, n: 0 };
      return { rule, sum: r2(s.sum), n: s.n, status: ruleStatus(rule, r2(s.sum), s.n, month) };
    });
    const fixedOut = rules.filter(x => x.rule.kind === 'out');
    return {
      month, rows: sel, byCat, rules, varCat, varExp, fixExp: r2(exp - varExp),
      inc: r2(inc), exp: r2(exp), rest: r2(inc - exp), trfIn: r2(trfIn), trfOut: r2(trfOut),
      fixedPaid: r2(fixedOut.reduce((s, x) => s + x.sum, 0)),
      fixedExpected: r2(fixedOut.reduce((s, x) => s + (x.rule.expected || 0), 0))
    };
  }

  // plusieurs mois additionnés (le mois en cours par défaut, ou la sélection d'Adam) : mêmes champs que summarize
  // + months (liste triée) et N ; chaque ligne fixe garde son prévu par mois, son état devient « Payé 2/3 mois »
  function summarizeMany(rows, months, ctx) {
    const ms = [...new Set(months)].sort();
    if (ms.length <= 1) return { ...summarize(rows, ms[0] || today().slice(0, 7), ctx), months: ms.length ? ms : [today().slice(0, 7)], N: 1 };
    const per = ms.map(mo => summarize(rows, mo, ctx));
    const add = key => {
      const o = {};
      per.forEach(p => Object.entries(p[key]).forEach(([k, v]) => { o[k] = (o[k] || 0) + v; }));
      Object.keys(o).forEach(k => { o[k] = r2(o[k]); });
      return o;
    };
    const tot = key => r2(per.reduce((s, p) => s + p[key], 0));
    const rules = ctx.rules.map((rule, i) => {
      const parts = per.map(p => p.rules[i]);
      const seen = parts.filter(x => x.n > 0).length, missing = parts.filter(x => x.status.k === 'miss' || x.status.k === 'late').length;
      const done = rule.kind === 'in' ? 'Reçu' : 'Payé';
      const status = seen === ms.length ? { k: 'ok', t: `${done} ${seen}/${ms.length} mois` }
        : seen ? { k: missing ? 'late' : 'wait', t: `${done} ${seen}/${ms.length} mois` }
        : { k: missing ? 'late' : 'wait', t: missing ? 'Pas vu' : 'À venir' };
      return { rule, sum: r2(parts.reduce((s, x) => s + x.sum, 0)), n: parts.reduce((s, x) => s + x.n, 0), seen, status };
    });
    return {
      month: ms[ms.length - 1], months: ms, N: ms.length, rows: per.flatMap(p => p.rows),
      byCat: add('byCat'), varCat: add('varCat'), rules,
      varExp: tot('varExp'), fixExp: tot('fixExp'), inc: tot('inc'), exp: tot('exp'), rest: tot('rest'),
      trfIn: tot('trfIn'), trfOut: tot('trfOut'), fixedPaid: tot('fixedPaid'), fixedExpected: tot('fixedExpected')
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

  return { CATS, norm, compile, hit, makeCtx, classify, summarize, summarizeMany, ruleStatus, recKey, recurring, shift: monthShift, monthLabel, titleCase, today, setToday, r2 };
})();

// ── Écran ──
let finAcc = [];            // comptes avec leurs opérations (réponse du serveur)
let finTx = [];             // opérations en euros, toutes banques confondues
let finForeign = 0;         // opérations dans une autre devise (non comptées)
let finTxVer = 0, finRowsKey = '', finRowsMemo = [];
let finMonthSel = '', finCat = '', finEditId = null, finLoading = false, finLoadedAt = 0, finAutoAt = 0, finMsg = '', finShown = [], finResentAt = '';
// recherche dans toutes les opérations : filtres (le texte tapé reste dans le champ)
const FIN_PAGE = 60;
let finType = '', finPeriodSel = '', finSortSel = 'd', finLimit = FIN_PAGE;
let finLastDW = 0;          // largeur du tableau du mois au dernier dessin (pour redessiner si la fenêtre change)
let finMonthsSel = [];      // mois additionnés (triés) ; vide = le seul mois finMonthSel, qui est toujours le dernier de la liste

function finClear() {
  finAcc = []; finTx = []; finForeign = 0; finTxVer++; finRowsKey = ''; finRowsMemo = [];
  finLoadedAt = 0; finMsg = ''; finCat = ''; finEditId = null; finShown = []; finMonthsSel = [];
  finType = ''; finPeriodSel = ''; finSortSel = 'd'; finLimit = FIN_PAGE;
  const q = document.getElementById('finSearch'); if (q) q.value = '';
  ['finNotice', 'finKpis', 'finDash', 'finFixInList', 'finFixOutList', 'finFixInTotal', 'finFixOutTotal', 'finSuggest', 'finTrend', 'finTxList', 'finSearchSum', 'finCover'].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = ''; });
}

// Règles d'Adam : la version la plus récente l'emporte (le stockage du serveur peut être en retard d'une minute)
function finConf() {
  const server = (((adamData || {}).settings || {}).fin) || null;
  let local = null;
  try { local = JSON.parse(adamRead('kanga_adam_fin') || 'null'); } catch (e) { /* illisible */ }
  const newer = local && local.updatedAt && (!server || !server.updatedAt || local.updatedAt > server.updatedAt);
  // même version, mais le serveur (ancien code) n'a gardé qu'une partie des noms ou des dépenses ajoutées : l'appareil garde la liste complète
  const clipped = local && server && local.updatedAt && local.updatedAt === server.updatedAt &&
    ((local.own || []).length > (server.own || []).length || (local.extras || []).length > (server.extras || []).length);
  if (newer || clipped) {
    if (newer && Date.now() - Date.parse(local.updatedAt) > 2 * 60 * 1000 && finResentAt !== local.updatedAt) {
      finResentAt = local.updatedAt;
      adamApi('/settings', { fin: local }).catch(() => {});   // le serveur ne l'a toujours pas : on la lui renvoie
    }
    return local;
  }
  if (server && server.updatedAt) adamStore('kanga_adam_fin', JSON.stringify(server));
  return server || { rules: [], own: [] };
}
async function finSaveConf(conf, okMsg) {
  // les dépenses ajoutées à la main restent telles quelles quand l'appelant ne parle que des lignes fixes et des noms
  const extras = 'extras' in conf ? (conf.extras || []) : (finConf().extras || []);
  const saved = { rules: conf.rules || [], own: conf.own || [], extras, updatedAt: new Date().toISOString() };
  adamStore('kanga_adam_fin', JSON.stringify(saved));          // gardé tout de suite sur l'appareil
  finPaint();                                                  // l'écran suit sans attendre la réponse du serveur
  try {
    const res = await adamApi('/settings', { fin: saved });
    if (!res.banks) toast('Mettez à jour le code du serveur Cloudflare pour enregistrer ces lignes', 'err');
    else {
      if (adamData) adamData.settings = res.settings || adamData.settings;
      const sf = (res.settings || {}).fin || {}, kept = (sf.own || []).length;
      if (kept < saved.own.length) toast(`Le serveur Cloudflare ne garde que ${kept} nom${kept > 1 ? 's' : ''} sur ${saved.own.length} : mettez son code à jour (kanga-banques.js)`, 'err');
      else if ((sf.extras || []).length < extras.length) toast('Le serveur Cloudflare n\'enregistre pas encore les dépenses ajoutées : mettez son code à jour (kanga-banques.js). Elles restent sur cet appareil.', 'err');
      else toast(okMsg, 'ok');
    }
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
// ── Période : le mois en cours par défaut ; on peut en choisir plusieurs pour les additionner ──
function finSelMonths() {
  const s = finMonthsSel;
  return s.length && s[s.length - 1] === finMonthSel ? s : [finMonthSel || FIN.today().slice(0, 7)];
}
function finSetMonths(list) {
  finMonthsSel = [...new Set(list)].sort();
  finMonthSel = finMonthsSel[finMonthsSel.length - 1];
  finXMonth = null;                                   // le formulaire des dépenses ajoutées revient au mois affiché
  finPaint();
}
// ‹ › font glisser toute la période d'un mois ; le libellé revient au seul mois en cours
function finMonth(delta) {
  if (delta === 0) finSetMonths([FIN.today().slice(0, 7)]);
  else finSetMonths(finSelMonths().map(mo => FIN.shift(mo, delta)));
}
function finToggleMonth(mo) {
  const s = finSelMonths().slice(), i = s.indexOf(mo);
  if (i >= 0) { if (s.length === 1) return; s.splice(i, 1); } else s.push(mo);
  finSetMonths(s);
}
// les n derniers mois, jusqu'au mois en cours
function finPreset(n) {
  const cur = FIN.today().slice(0, 7);
  finSetMonths(Array.from({ length: n }, (_, i) => FIN.shift(cur, -(n - 1 - i))));
}
const finContiguous = s => s.every((mo, i) => i === 0 || FIN.shift(s[i - 1], 1) === mo);
// « Décembre 2026 », « Octobre – Décembre 2026 » (de suite), « 3 mois choisis » (séparés)
function finPeriodLabel(s) {
  if (s.length === 1) return FIN.monthLabel(s[0]);
  if (!finContiguous(s)) return `${s.length} mois choisis`;
  const f = FIN.monthLabel(s[0]).split(' '), l = FIN.monthLabel(s[s.length - 1]);
  return `${f[0]}${f[1] !== l.split(' ')[1] ? ' ' + f[1] : ''} – ${l}`;
}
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
  const sel = finSelMonths();
  document.getElementById('finMonthLbl').textContent = finPeriodLabel(sel);
  const m = FIN.summarize(rows, finMonthSel, ctx);          // le dernier mois choisi : état des lignes fixes
  const M = FIN.summarizeMany(rows, sel, ctx);              // tous les mois choisis, additionnés : chiffres et tableau

  finPaintNotice(rows);
  // chiffres de la période (un seul mois par défaut)
  const tile = (label, v, sub, cls) => `<div class="aa-kpi"><span>${label}</span><b class="adam-money ${cls || ''}">${finMoney(v)}</b><small>${sub || '&nbsp;'}</small></div>`;
  const sal = (M.byCat.salaire || 0) + (M.byCat.aide || 0);
  const rate = M.inc > 0 ? Math.round(M.rest / M.inc * 100) : null;
  document.getElementById('finKpis').innerHTML =
    tile('Entrées', M.inc, `dont salaire et aides ${finMoney(sal)}`, 'val-pos') +
    tile('Dépenses', M.exp, `dont fixes ${finMoney(M.fixedPaid)}`) +
    tile(M.N > 1 ? 'Reste de la période' : 'Reste du mois', M.rest, rate === null ? 'aucune entrée vue' : `${rate} % des entrées`, M.rest < 0 ? 'val-neg' : 'val-pos') +
    tile(M.N > 1 ? 'Fixes sur la période' : 'Fixes par mois', M.fixedExpected, M.fixedExpected ? `${finMoney(M.fixedPaid)} déjà payés` : 'ajoutez vos lignes fixes');

  finPaintDash(M);
  finPaintFixed(m);
  finPaintSuggest(rows);
  finPaintTrend(rows, ctx);
  finPaintTx();
  finPaintCover();
  const ownEl = document.getElementById('finOwn');
  if (ownEl && document.activeElement !== ownEl) ownEl.value = (conf.own || []).join(', ');
  finKindChange(true);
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
  if (mo) mo.textContent = `Statut affiché : ${FIN.monthLabel(finMonthSel)} ` + (finSelMonths().length > 1 ? '(le dernier mois de la période choisie).' : '(changez de mois dans le tableau en haut).');
}

// ── Tableau du mois (en haut de la section des lignes fixes) ──
// Entrées fixes − charges fixes − autres dépenses = reste, puis le détail de chaque poste. Couleurs : voir les variables --v-*.
const finOpenCats = new Set();
function finToggleCat(el) { if (el.open) finOpenCats.add(el.dataset.c); else finOpenCats.delete(el.dataset.c); }
const finDM = d => `${d.slice(8)}/${d.slice(5, 7)}`;
const finPct = (v, base) => (base > 0 ? Math.round(v / base * 100) : 0);
const finStCls = { ok: 'ok', diff: 'diff', late: 'late', miss: 'late', wait: 'wait' };

// opérations d'une catégorie regroupées par nom (Carrefour, Amazon…), les plus lourdes d'abord
function finGroups(list) {
  const g = new Map();
  list.forEach(r => {
    const k = FIN.recKey(r.n) || FIN.norm(r.n) || '—';
    const e = g.get(k) || g.set(k, { k, n: 0, sum: 0, last: '' }).get(k);
    e.n++; e.sum = FIN.r2(e.sum - r.a); if (r.d > e.last) e.last = r.d;
  });
  return [...g.values()].sort((a, b) => b.sum - a.sum);
}

// choix des mois : raccourcis (ce mois, 3, 6, 12 mois) et une pastille par mois pour en additionner plusieurs
function finPeriodBar(sel) {
  const cur = FIN.today().slice(0, 7), N = sel.length;
  const end = sel[N - 1] > cur ? sel[N - 1] : cur;
  let first = FIN.shift(end, -11);
  if (sel[0] < first) first = sel[0];
  const chips = [];
  for (let mo = first; mo <= end && chips.length < 48; mo = FIN.shift(mo, 1)) {
    chips.push(`<button type="button" class="fd-mchip" aria-pressed="${sel.includes(mo)}" onclick="finToggleMonth('${mo}')" title="${esc(FIN.monthLabel(mo))}">${esc(finMonthShort(mo))} ${mo.slice(2, 4)}</button>`);
  }
  const isPre = n => N === n && sel[N - 1] === cur && FIN.shift(cur, -(n - 1)) === sel[0] && finContiguous(sel);
  const pre = [[1, 'Ce mois'], [3, '3 mois'], [6, '6 mois'], [12, '12 mois']];
  const preOn = pre.some(([n]) => isPre(n));
  const custom = !preOn && (N > 1 || sel[0] !== cur);                  // une période choisie à la main (ou un autre mois)
  const btns = pre.map(([n, l]) => `<button type="button" aria-pressed="${isPre(n)}" onclick="finPreset(${n})">${l}</button>`).join('');
  // les 12 pastilles restent repliées : un bouton les ouvre
  return `<div class="fd-period"><div class="adam-seg fd-presets" role="group" aria-label="Périodes rapides">${btns}</div>
    <button type="button" class="fd-pick${custom || finPickOpen ? ' on' : ''}" data-custom="${custom ? 1 : 0}" aria-expanded="${finPickOpen}" aria-controls="fdPick" onclick="finTogglePick(this)">${custom && N > 1 ? esc(N + ' mois choisis') : 'Choisir les mois'}<span class="fd-caret" aria-hidden="true"></span></button></div>
    <div class="fd-pickpanel" id="fdPick"${finPickOpen ? '' : ' hidden'}><div class="fd-chips" role="group" aria-label="Mois à additionner">${chips.join('')}</div>
      <p class="fd-phint">Touchez plusieurs mois pour les additionner${N > 1 ? ` (${esc(finPeriodLabel(sel))})` : ''}. « Ce mois » revient au mois en cours.</p></div>`;
}
let finPickOpen = false;
function finTogglePick(btn) {
  finPickOpen = !finPickOpen;
  const p = document.getElementById('fdPick');
  if (p) p.hidden = !finPickOpen;
  if (btn) { btn.setAttribute('aria-expanded', String(finPickOpen)); btn.classList.toggle('on', finPickOpen || btn.dataset.custom === '1'); }
}

function finPaintDash(m) {
  const el = document.getElementById('finDash');
  if (!el) return;
  const conf = finConf(), N = m.N || 1, sel = m.months || [m.month];
  const ins = m.rules.filter(x => x.rule.kind === 'in'), outs = m.rules.filter(x => x.rule.kind === 'out');
  const sumExp = l => FIN.r2(l.reduce((s, x) => s + (x.rule.expected || 0), 0) * N);   // prévu par mois × nombre de mois
  const I = sumExp(ins), F = sumExp(outs), V = Math.max(0, m.varExp);
  const xs = finExtrasFor(conf, sel), X = xs.total;                   // dépenses ajoutées à la main : déduites de « Il vous reste »
  const nav = `<div class="adam-seg fin-monthnav" role="group" aria-label="Période affichée"><button type="button" onclick="finMonth(-1)" aria-label="Mois précédent">‹</button><button type="button" class="lbl" onclick="finMonth(0)" title="Revenir au mois en cours">${esc(finPeriodLabel(sel))}</button><button type="button" onclick="finMonth(1)" aria-label="Mois suivant">›</button></div>`;
  const noAmt = m.rules.filter(x => !x.rule.expected).length;
  let html = `<div class="fd-head"><div><h3>${N > 1 ? 'Ma période en un coup d\'œil' : 'Mon mois en un coup d\'œil'}</h3><p>Ce qu'il vous reste après vos charges et vos dépenses. Les virements ne sont pas comptés : ils viennent après.</p></div>${nav}</div>` + finPeriodBar(sel);
  const anySpend = Object.values(m.varCat).some(v => Math.abs(v) >= 0.005);
  const trf = finTransferCard(m, conf);
  if (!m.rules.length && !anySpend && !trf && !X) { el.innerHTML = html + '<div class="a-empty">Ajoutez vos entrées et sorties fixes plus bas : le tableau se remplit tout seul.</div>'; return; }
  const binds = [];
  const W0 = (el.clientWidth || 760) - 38;
  const pies = finBudgetDonut(m, I, F, V, X, binds) + finCatDonut(m, V, X, binds);
  html += finFlowCard(m, I, F, V, X, xs.items.length, ins) +
    (noAmt ? `<p class="fd-note">${noAmt} ligne${noAmt > 1 ? 's' : ''} fixe${noAmt > 1 ? 's' : ''} sans montant : non comptée${noAmt > 1 ? 's' : ''} dans ces totaux.</p>` : '') +
    (pies ? `<div class="fd-cols">${pies}</div>` : '') +
    finPaceCard(m, I, F, X, W0, binds) +
    `<div class="fd-cols">${finFixedCard(m, outs, F)}${finSpendCard(m, I, F, xs)}</div>` + trf;
  // ce qu'on était en train de saisir (nom, montant, case cochée, champ actif) survit au redessin
  const keep = {};
  ['fdXLabel', 'fdXAmt'].forEach(id => { const n = document.getElementById(id); if (n) keep[id] = n.value; });
  const evOld = document.getElementById('fdXEvery'), evOn = !!(evOld && evOld.checked);
  const ae = document.activeElement, focusId = ae && ae.id && el.contains(ae) ? ae.id : '';
  el.innerHTML = html;
  Object.keys(keep).forEach(id => { const n = document.getElementById(id); if (n && keep[id] !== '') n.value = keep[id]; });
  const evNew = document.getElementById('fdXEvery'); if (evNew && evOn) evNew.checked = true;
  if (focusId) { const n = document.getElementById(focusId); if (n && document.activeElement !== n) n.focus({ preventScroll: true }); }
  finLastDW = el.clientWidth || 0;
  binds.forEach(f => f());
}

// ── Dépenses ajoutées à la main (hors charges fixes) : elles se déduisent de « Il vous reste » ──
// { id, label, amount, month: 'AAAA-MM', every: true = chaque mois à partir de ce mois }
const FIN_EXTRA_MAX = 60;
function finExtrasFor(conf, months) {
  const items = [], other = {};                       // other : les ajouts qui tombent sur d'autres mois (mois → nombre)
  let total = 0;
  (Array.isArray(conf.extras) ? conf.extras : []).forEach(e => {
    if (!(e.amount > 0)) return;
    const n = months.filter(mo => (e.every ? mo >= e.month : mo === e.month)).length;
    if (!n) { other[e.month] = (other[e.month] || 0) + 1; return; }
    const t = FIN.r2(e.amount * n);
    items.push({ e, n, total: t });
    total = FIN.r2(total + t);
  });
  items.sort((a, b) => b.total - a.total);
  return { items, total, other };
}
// le mois choisi dans le formulaire : celui qu'on regarde, sauf si on en a choisi un autre depuis (on y reste tant qu'on ne change pas de mois)
let finXMonth = null;
function finXFormMonth() { return finXMonth && finXMonth.sel === finMonthSel ? finXMonth.val : (finMonthSel || FIN.today().slice(0, 7)); }
function finXMonthPick(v) { finXMonth = { sel: finMonthSel, val: v }; }
// liste de mois proposée : de 11 mois avant à 6 mois après le mois en cours, plus le mois voulu s'il est en dehors
function finMonthOpts(value) {
  const cur = FIN.today().slice(0, 7), set = new Set();
  for (let mo = FIN.shift(cur, -11); mo <= FIN.shift(cur, 6); mo = FIN.shift(mo, 1)) set.add(mo);
  [value, finMonthSel].forEach(v => { if (v) set.add(v); });
  return [...set].sort().map(mo => `<option value="${mo}"${mo === value ? ' selected' : ''}>${esc(FIN.monthLabel(mo))}</option>`).join('');
}
// changer le mois d'une dépense déjà ajoutée
function finExtraMonth(id, mo) {
  const conf = finConf(), extras = (conf.extras || []).slice();
  const i = extras.findIndex(x => x.id === id);
  if (i < 0 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mo) || extras[i].month === mo) return;
  extras[i] = { ...extras[i], month: mo };
  finSaveConf({ rules: conf.rules, own: conf.own, extras }, `« ${extras[i].label} » : ${FIN.monthLabel(mo).toLowerCase()}${finSelMonths().includes(mo) ? '' : ' (hors de la période affichée)'}`);
}
// le bouton « Ajouter une dépense » du grand chiffre mène au formulaire
function finFocusExtra() {
  const f = document.getElementById('fdXLabel');
  if (!f) return;
  f.scrollIntoView({ behavior: 'smooth', block: 'center' });
  f.focus({ preventScroll: true });
}
async function finExtraAdd(e) {
  e.preventDefault();
  const lab = document.getElementById('fdXLabel'), amt = document.getElementById('fdXAmt'), ev = document.getElementById('fdXEvery');
  const label = lab.value.trim().slice(0, 60);
  if (!label) { toast('Donnez un nom à la dépense', 'err'); lab.focus(); return false; }
  const a = finNum(amt.value);
  if (!(a > 0)) { toast('Indiquez le montant (plus de 0 €)', 'err'); amt.focus(); return false; }
  const conf = finConf(), extras = (conf.extras || []).slice();
  if (extras.length >= FIN_EXTRA_MAX) { toast(`${FIN_EXTRA_MAX} dépenses ajoutées au maximum : supprimez les plus anciennes`, 'err'); return false; }
  const moEl = document.getElementById('fdXMonth'), month = moEl && /^\d{4}-(0[1-9]|1[0-2])$/.test(moEl.value) ? moEl.value : finXFormMonth();
  const every = !!(ev && ev.checked);
  extras.push({ id: genId(), label, amount: a, month, every });
  lab.value = ''; amt.value = ''; if (ev) ev.checked = false;
  const here = finSelMonths().includes(month) || (every && finSelMonths().some(mo => mo >= month));
  await finSaveConf({ rules: conf.rules, own: conf.own, extras }, here
    ? `« ${label} » ajouté : ${finMoney(a)} de moins dans « Il vous reste »`
    : `« ${label} » ajouté en ${FIN.monthLabel(month).toLowerCase()} (hors de la période affichée)`);
  const n = document.getElementById('fdXLabel'); if (n) n.focus({ preventScroll: true });
  return false;
}
function finExtraSet(id, raw) {
  const conf = finConf(), extras = (conf.extras || []).slice();
  const i = extras.findIndex(x => x.id === id);
  if (i < 0) return;
  const v = finNum(raw);
  if (!(v > 0)) { toast('Montant à 0 : utilisez la corbeille pour supprimer cette dépense', 'err'); finPaint(); return; }
  if (v === extras[i].amount) return;
  extras[i] = { ...extras[i], amount: v };
  finSaveConf({ rules: conf.rules, own: conf.own, extras }, `« ${extras[i].label} » : ${finMoney(v)}`);
}
function finExtraDel(id) {
  const conf = finConf(), x = (conf.extras || []).find(y => y.id === id);
  if (!x || !confirm(`Supprimer « ${x.label} » (${finMoney(x.amount)}) ?`)) return;
  finSaveConf({ rules: conf.rules, own: conf.own, extras: conf.extras.filter(y => y.id !== id) }, `« ${x.label} » supprimé`);
}

// 1) Le chiffre qui compte (ce qu'il vous reste), le détail ligne par ligne, et une seule barre qui montre où va l'argent
//    X = dépenses ajoutées à la main, xn = leur nombre : elles se déduisent de « Il vous reste » comme les autres dépenses
function finFlowCard(m, I, F, V, X, xn, ins) {
  if (!I && !F && !V && !X) return '';
  const hasIn = I > 0, N = m.N || 1, sel = m.months || [m.month], per = N > 1 ? 'sur la période' : 'ce mois';
  const room = hasIn ? Math.max(0, FIN.r2(I - F)) : 0;                 // ce qu'on peut dépenser après les charges fixes
  const okV = hasIn ? Math.min(V, room) : V;                           // dépenses lues couvertes par les entrées
  const okX = hasIn ? Math.min(X, Math.max(0, FIN.r2(room - okV))) : X;   // ajouts couverts par les entrées
  const over = FIN.r2(V + X - okV - okX);                              // dépenses au-delà des entrées
  const left = hasIn ? FIN.r2(I - F - V - X) : null;
  const tot = FIN.r2(F + V + X);
  const S = Math.max(hasIn ? I : 0, tot, 1);
  const seg = (v, cls) => (v >= 0.005 ? `<i class="fd-seg ${cls}" style="flex:${(v / S * 1000).toFixed(2)} 1 0"></i>` : '');
  const recv = FIN.r2(ins.reduce((s, x) => s + x.sum, 0));
  const cur = FIN.today().slice(0, 7);
  const recvTxt = recv >= I - 0.005 ? 'tout est reçu' : recv > 0.005 ? `déjà reçu : <span class="adam-money">${finMoney(recv)}</span>` : (sel[sel.length - 1] >= cur ? 'pas encore reçu' : 'rien reçu');
  // le détail : ce qui entre, puis tout ce qui sort
  const list = [];
  if (hasIn) list.push(['in', 'Entrées fixes', `prévues · ${recvTxt}`, I]);
  if (F > 0) list.push(['fix', 'Charges fixes', N > 1 ? `≈ <span class="adam-money">${finMoney(FIN.r2(F / N))}</span> par mois` : `≈ <span class="adam-money">${finMoney(FIN.r2(F * 12))}</span> par an`, F]);
  list.push(['var', 'Autres dépenses', `lues sur vos comptes, hors charges fixes`, V]);
  if (X > 0) list.push(['extra', 'Dépenses ajoutées', `${xn} ajout${xn > 1 ? 's' : ''} à la main`, X]);
  const ledger = list.length > 1 ? `<div class="fd-ledger" role="list">${list.map(([cls, name, sub, val], i) => {
    const sign = hasIn ? (cls === 'in' ? '+' : '−') : (i ? '+' : '');
    return `<div class="fd-lrow" role="listitem"><span class="fd-lop" aria-hidden="true">${sign}</span><span class="fd-lname"><b><i class="fd-dot ${cls}"></i>${name}</b><small>${sub}</small></span><b class="adam-money fd-lval">${finMoney(val)}</b></div>`;
  }).join('')}</div>` : '';
  // le grand chiffre
  let hl, hv, hcls = '', hmod = '', hsub;
  if (hasIn) {
    if (left >= 0) {
      hl = 'Il vous reste'; hv = left; hcls = 'val-pos'; hsub = `${finPct(left, I)} % de vos entrées fixes`;
      if (N === 1 && sel[0] === cur && left > 0.005) {                 // mois en cours : de quoi tenir jusqu'à la fin
        const dim = new Date(Date.UTC(+cur.slice(0, 4), +cur.slice(5), 0)).getUTCDate(), days = dim - (+FIN.today().slice(8)) + 1;
        if (days >= 1) hsub += ` · ≈ <span class="adam-money">${finMoney(FIN.r2(left / days))}</span> par jour jusqu'à la fin du mois`;
      }
    } else { hl = 'Dépassement'; hv = left; hcls = 'val-neg'; hmod = ' neg'; hsub = 'dépensé au-delà de vos entrées'; }
  } else if (list.length > 1) { hl = 'Total dépensé'; hv = tot; hsub = 'charges fixes + autres dépenses'; }
  else { hl = 'Autres dépenses'; hv = V; hsub = `${per}, hors charges fixes`; }
  const hero = `<div class="fd-hero${hmod}"><span class="fd-hlbl">${hl}</span><b class="fd-hval adam-money ${hcls}">${finMoney(hv)}</b><span class="fd-hsub">${hsub}</span>` +
    `<button type="button" class="btn btn-sm fd-hbtn" onclick="finFocusExtra()" title="Une dépense qui n'est pas (encore) sur vos comptes : elle se déduit de « Il vous reste »">${svgIc('plus')}Ajouter une dépense</button></div>`;
  const showMark = hasIn && tot > I + 0.005;
  const markPct = hasIn ? I / S * 100 : 0;
  const mark = showMark ? `<span class="fd-mark ${markPct > 80 ? 'r' : markPct < 14 ? 'l' : ''}" style="left:${markPct.toFixed(2)}%"><em>Entrées</em></span>` : '';
  const bar = `<div class="fd-barwrap"><div class="fd-bar" role="img" aria-label="Où va l'argent : charges fixes ${finMoney(F)}, autres dépenses ${finMoney(V)}${X > 0 ? ', dépenses ajoutées ' + finMoney(X) : ''}${hasIn ? ', reste ' + finMoney(left) : ''}">${seg(F, 'fix')}${seg(okV, 'var')}${seg(okX, 'extra')}${seg(over, 'over')}${seg(hasIn ? Math.max(0, left) : 0, 'left')}</div>${mark}</div>`;
  let cap = '';
  if (hasIn) cap = room > 0
    ? `Après les charges fixes, il reste <b class="adam-money">${finMoney(room)}</b> à dépenser ${per} : <b>${finPct(V + X, room)} %</b> déjà utilisé${X > 0 ? ` (dont <b class="adam-money">${finMoney(X)}</b> ajoutés à la main)` : ''}.`
    : 'Les charges fixes prévues dépassent déjà les entrées prévues.';
  return `<section class="fd-flow"><div class="fd-fgrid${ledger ? '' : ' solo'}">${hero}${ledger}</div>${bar}${cap ? `<p class="fd-cap">${cap}</p>` : ''}</section>`;
}

// ── Camemberts (anneaux) : au plus 6 parts, chaque part nommée avec son montant et son pourcentage ──
function finDonut(id, slices, centerLbl, centerVal, centerCls, binds) {
  const S = 196, c = S / 2, r = 76, th = 26, gap = 0.028;
  const list = slices.filter(s => s.v > 0.004);
  const tot = list.reduce((s, x) => s + x.v, 0);
  if (!list.length || tot <= 0) return '';
  const pt = (ang, rad) => [c + rad * Math.cos(ang), c + rad * Math.sin(ang)];
  let a = -Math.PI / 2, g = '';
  const items = [];
  list.forEach(sl => {
    const sweep = sl.v / tot * 2 * Math.PI, a0 = a, a1 = a + sweep, mid = (a0 + a1) / 2, tp = pt(mid, r + th / 2);
    a = a1;
    items.push({ x: tp[0], y: tp[1] - th / 2, html: `<small>${esc(sl.label)}</small><b>${finMoney(sl.v)}</b><small>${finPct(sl.v, tot)} % du total</small>` });
    let d;
    if (sl.v / tot > 0.9995) d = `M${c - r},${c}A${r},${r} 0 1 1 ${c + r},${c}A${r},${r} 0 1 1 ${c - r},${c}`;
    else {
      const e = sweep > gap * 3 ? gap / 2 : 0, p0 = pt(a0 + e, r), p1 = pt(a1 - e, r);
      d = `M${p0[0].toFixed(2)},${p0[1].toFixed(2)}A${r},${r} 0 ${sweep - 2 * e > Math.PI ? 1 : 0} 1 ${p1[0].toFixed(2)},${p1[1].toFixed(2)}`;
    }
    g += `<g class="fv-hit" tabindex="0" role="img" aria-label="${esc(sl.label)} : ${finMoney(sl.v)}, ${finPct(sl.v, tot)} %"><path class="fv-mark" d="${d}" fill="none" stroke="${sl.color}" stroke-width="${th}"/></g>`;
  });
  const legend = list.map(sl => `<li><i class="fd-dot" style="background:${sl.color}"></i><span>${esc(sl.label)}</span><b class="adam-money">${finMoney(sl.v)}</b><small>${finPct(sl.v, tot)} %</small></li>`).join('');
  binds.push(() => finBindTip(document.getElementById(id), S, items));
  return `<div class="fd-dwrap"><div class="adam-chart fd-donut" id="${id}"><svg width="${S}" height="${S}" viewBox="0 0 ${S} ${S}" class="a-svg" role="group" aria-label="${esc(centerLbl)} ${esc(centerVal)}">${g}
      <text x="${c}" y="${c - 1}" text-anchor="middle" class="fd-dc-v ${centerCls || ''}" style="font-size:${centerVal.length <= 8 ? 20 : centerVal.length <= 10 ? 18 : centerVal.length <= 12 ? 16 : 14}px">${esc(centerVal)}</text><text x="${c}" y="${c + 17}" text-anchor="middle" class="fd-dc-l">${esc(centerLbl)}</text></svg>
      <div class="adam-tip adam-money" style="display:none"></div></div><ul class="fd-leg">${legend}</ul></div>`;
}
// camembert 1 : le budget du mois (charges fixes, autres dépenses, ce qu'il reste)
function finBudgetDonut(m, I, F, V, X, binds) {
  if (!F && !V && !X) return '';
  const hasIn = I > 0, left = hasIn ? FIN.r2(I - F - V - X) : 0;
  const slices = [{ label: 'Charges fixes', v: F, color: 'var(--v-fix)' }, { label: 'Autres dépenses', v: V, color: 'var(--v-var)' }];
  if (X > 0) slices.push({ label: 'Ajoutées à la main', v: X, color: 'var(--v-xtra)' });
  if (hasIn && left > 0) slices.push({ label: 'Reste', v: left, color: 'var(--v-in)' });
  const center = hasIn ? (left >= 0 ? ['Il reste', finMoney(left), 'val-pos'] : ['Dépassement', finMoney(left), 'val-neg']) : ['Total dépensé', finMoney(FIN.r2(F + V + X)), ''];
  const body = finDonut('fdDonutBudget', slices, center[0], center[1], center[2], binds);
  return body ? `<section class="fd-card fd-pie"><div class="fd-card-head"><h4>${hasIn ? 'Où va mon salaire' : (m.N > 1 ? 'Mes dépenses sur la période' : 'Mes dépenses du mois')}</h4><small>${hasIn ? 'parts de vos entrées fixes' : 'charges fixes et autres'}</small></div>${body}</section>` : '';
}
// camembert 2 : les autres dépenses par catégorie (5 plus grosses, le reste regroupé)
function finCatDonut(m, V, X, binds) {
  const cats = Object.entries(m.varCat).filter(([, v]) => v >= 0.005).sort((a, b) => b[1] - a[1]);
  if (!cats.length && !(X > 0)) return '';
  const keep = X > 0 ? 4 : 5;                          // au plus 6 parts : les ajouts à la main prennent une place
  const top = cats.slice(0, keep).map(([c, v]) => ({ label: FIN.CATS[c].label, v, color: FIN.CATS[c].color }));
  const rest = FIN.r2(cats.slice(keep).reduce((s, [, v]) => s + v, 0));
  if (rest > 0) top.push({ label: 'Autres catégories', v: rest, color: '#c4cad4' });
  if (X > 0) top.push({ label: 'Ajoutées à la main', v: X, color: 'var(--v-xtra)' });
  const body = finDonut('fdDonutCats', top, 'Dépensé', finMoney(FIN.r2(V + X)), '', binds);
  return body ? `<section class="fd-card fd-pie"><div class="fd-card-head"><h4>Autres dépenses par catégorie</h4><small>hors charges fixes et virements${X > 0 ? ', ajouts à la main compris' : ''}</small></div>${body}</section>` : '';
}

// ── Rythme de la période : dépenses cumulées jour après jour, face à ce qu'il reste à dépenser ──
// Un seul mois : un repère par jour. Plusieurs mois : les jours se suivent, un trait sépare les mois (au plus ~60 zones de survol).
function finPaceCard(m, I, F, X, W0, binds) {
  if (!(m.varExp > 0.005)) return '';
  const N = m.N || 1, months = m.months || [m.month];
  const t = FIN.today(), cur = t.slice(0, 7);
  const axis = [], starts = [];                       // tous les jours des mois choisis, jusqu'au mois en cours
  months.filter(mo => mo <= cur).forEach(mo => {
    const [yr, mn] = mo.split('-').map(Number), dim = new Date(Date.UTC(yr, mn, 0)).getUTCDate();
    starts.push({ i: axis.length, mo });
    for (let d = 1; d <= dim; d++) axis.push(mo + '-' + String(d).padStart(2, '0'));
  });
  const D = axis.length, upto = axis.filter(d => d <= t).length;
  if (!upto) return '';
  const spent = {};
  m.rows.forEach(r => { if (FIN.CATS[r.cat].kind === 'out' && !r.rule) spent[r.d] = FIN.r2((spent[r.d] || 0) - r.a); });
  const cum = []; let s = 0;
  for (let i = 0; i < upto; i++) { s = FIN.r2(s + (spent[axis[i]] || 0)); cum.push(s); }
  const room = I > 0 ? Math.max(0, FIN.r2(I - F - X)) : null;   // les ajouts à la main sont déjà retirés de ce qu'il reste à dépenser
  const W = Math.max(280, Math.round(W0)), H = 230, L = 46, R = 14, T = 16, B = 28;
  const { y0, y1, step } = finNiceScale(Math.min(0, ...cum), Math.max(...cum, room || 0, 1));
  const y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const slot = (W - L - R) / D, x = i => L + (i + 0.5) * slot;
  let line = '';
  for (let i = 0; i < upto; i++) line += (i ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(cum[i]).toFixed(1);
  const area = `${line}L${x(upto - 1).toFixed(1)},${y(0).toFixed(1)}L${x(0).toFixed(1)},${y(0).toFixed(1)}Z`;
  const cross = room !== null ? cum.findIndex(v => v > room + 0.005) : -1;
  const dt = d => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8)));
  const wd = d => dt(d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', ...(N > 1 ? { year: 'numeric' } : {}), timeZone: 'UTC' });
  const sd = d => dt(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const items = [];
  let hits = '';
  const grp = Math.ceil(upto / 62);                    // jours regroupés dans une zone de survol
  for (let a = 0; a < upto; a += grp) {
    const b = Math.min(a + grp, upto) - 1;
    let sp = 0; for (let i = a; i <= b; i++) sp += spent[axis[i]] || 0;
    const name = grp === 1 ? wd(axis[a]) : `${sd(axis[a])} – ${sd(axis[b])}`;
    items.push({ x: x((a + b) / 2), y: y(cum[b]), html: `<small>${esc(name)}</small><b>${finMoney(cum[b])}</b><small>${grp === 1 ? 'dépensé ce jour' : 'dépensé sur ces jours'} : <span>${finMoney(FIN.r2(sp))}</span></small>` });
    hits += `<g class="fv-hit" tabindex="0" role="img" aria-label="${esc(name)} : ${finMoney(cum[b])} cumulés"><rect class="fd-slot" x="${(x(a) - slot / 2).toFixed(1)}" y="${T}" width="${((b - a + 1) * slot).toFixed(1)}" height="${H - T - B}"/></g>`;
  }
  let xl = '', seps = '';
  if (N === 1) {                                       // un mois : les jours 1, 5, 10…
    const dim = D;
    xl = [1, 5, 10, 15, 20, 25, dim].filter((d, i, a) => a.indexOf(d) === i && (d === dim ? dim - 25 >= 3 || dim < 25 : true))
      .map(d => `<text x="${x(d - 1).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="a-axis">${d}</text>`).join('');
  } else {                                             // plusieurs mois : le nom du mois au début de chaque mois
    let lastX = -99;
    starts.forEach((st, k) => {
      const px = x(st.i) + (k === 0 ? 0 : -slot / 2);
      if (k) seps += `<line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${T}" y2="${y(0).toFixed(1)}" class="fd-msep"/>`;
      const mid = px + slot * (starts[k + 1] ? starts[k + 1].i - st.i : D - st.i) / 2;
      if (mid - lastX >= 38) { xl += `<text x="${mid.toFixed(1)}" y="${H - 8}" text-anchor="middle" class="a-axis">${esc(finMonthShort(st.mo))}</text>`; lastX = mid; }
    });
  }
  const budget = room !== null ? `<line x1="${L}" x2="${W - R}" y1="${y(room).toFixed(1)}" y2="${y(room).toFixed(1)}" class="fd-budget"/><text x="${W - R}" y="${(y(room) - 6).toFixed(1)}" text-anchor="end" class="fd-bl">Reste à dépenser : ${aShort(room)} €</text>` : '';
  const todayMark = upto < D ? `<line x1="${x(upto - 1).toFixed(1)}" x2="${x(upto - 1).toFixed(1)}" y1="${T}" y2="${y(0).toFixed(1)}" class="fd-today"/>` : '';
  const crossMark = cross >= 0 ? `<circle cx="${x(cross).toFixed(1)}" cy="${y(cum[cross]).toFixed(1)}" r="5" fill="var(--v-neg)" stroke="var(--surface-solid)" stroke-width="2"/>` : '';
  let cap = '';
  if (cross >= 0) cap = `Vous avez dépassé le reste à dépenser le <b>${finDM(axis[cross])}</b>.`;
  else if (upto < D && upto >= 5) {
    const rate = FIN.r2(cum[upto - 1] / upto), proj = FIN.r2(cum[upto - 1] / upto * D);
    cap = `À ce rythme (<b class="adam-money">${finMoney(rate)}</b> par jour), ${N > 1 ? 'la période' : 'le mois'} finira à environ <b class="adam-money">${finMoney(proj)}</b> de dépenses` +
      (room !== null ? (proj > room ? ` : <b class="val-neg">plus que le reste à dépenser</b>.` : ' : dans votre reste à dépenser.') : '.');
  }
  const table = `<details class="adam-table"><summary>Voir jour par jour</summary><div class="table-scroll"><table class="fin-trend"><thead><tr><th>Jour</th><th>Dépensé ce jour</th><th>Cumul</th></tr></thead><tbody>` +
    cum.map((c, i) => (Math.abs(spent[axis[i]] || 0) >= 0.005 ? `<tr><td>${esc(wd(axis[i]))}</td><td class="adam-money">${finMoney(FIN.r2(spent[axis[i]]))}</td><td class="adam-money">${finMoney(c)}</td></tr>` : '')).join('') + '</tbody></table></div></details>';
  binds.push(() => finBindTip(document.getElementById('fdPace'), W, items));
  return `<section class="fd-card fd-pace"><div class="fd-card-head"><h4><i class="fd-dot var"></i>${N > 1 ? 'Rythme de la période' : 'Rythme du mois'}</h4><small>dépenses cumulées hors charges fixes, jour après jour${X > 0 && room !== null ? ' · ajouts à la main déjà retirés du reste' : ''}</small></div>
    <div class="fv-legend"><span><i class="fd-line"></i>Dépenses cumulées</span>${room !== null ? '<span><i class="fd-line dash"></i>Reste à dépenser</span>' : ''}${cross >= 0 ? '<span><i class="dot" style="background:var(--v-neg)"></i>Dépassé</span>' : ''}</div>
    <div class="adam-chart" id="fdPace"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="a-svg fv-svg" role="group" aria-label="Dépenses cumulées ${N > 1 ? 'de la période' : 'du mois'}">
      ${finGridSvg(y, y0, y1, step, L, W, R)}${seps}${budget}${todayMark}<path d="${area}" class="fd-area"/><path d="${line}" class="fd-curve"/>${crossMark}${hits}${xl}</svg>
      <div class="adam-tip adam-money" style="display:none"></div></div>${cap ? `<p class="fd-cap">${cap}</p>` : ''}${table}</section>`;
}

// 2) Chaque charge fixe, de la plus lourde à la plus légère, avec son état (du mois, ou « Payé 2/3 mois » sur plusieurs mois)
function finFixedCard(m, outs, F) {
  if (!outs.length) return '';
  const N = m.N || 1;
  const lines = outs.slice().sort((a, b) => (b.rule.expected || 0) - (a.rule.expected || 0));
  const max = Math.max(...lines.map(x => (x.rule.expected || 0) * N), 1);
  const rows = lines.map(x => {
    const r = x.rule, st = x.status, exp = FIN.r2((r.expected || 0) * N);
    const last = x.n ? m.rows.reduce((a, t) => (t.rule === r.id && t.d > a ? t.d : a), '') : '';
    const note = N > 1 ? (x.n ? `${st.t} · dernier le ${finDM(last)}` : st.t)
      : x.n ? `Payé le ${finDM(last)}${x.n > 1 ? ' (×' + x.n + ')' : ''}${st.k === 'diff' ? ' · ' + st.t : ''}` : st.t;
    return `<div class="fd-row"><span class="fd-name"><b>${esc(r.label)}</b><small class="fd-st ${finStCls[st.k] || 'wait'}">${esc(note)}</small></span>
      <span class="fin-track"><i style="width:${exp ? Math.max(2, exp / max * 100).toFixed(1) : 0}%;background:var(--v-fix)"></i></span>
      <b class="adam-money fd-val">${exp ? finMoney(exp) : '—'}</b></div>`;
  }).join('');
  return `<section class="fd-card fd-fixed"><div class="fd-card-head"><h4><i class="fd-dot fix"></i>Charges fixes</h4><span><b class="adam-money">${finMoney(F)}</b> <small>${N > 1 ? 'sur la période' : 'par mois'}</small></span></div>${rows}</section>`;
}

// 3) Où part le reste : dépenses hors charges fixes par catégorie ; une catégorie se déplie en noms (Carrefour, Amazon…)
//    Un nom qui n'est pas une dépense (un virement, un envoi) se retire d'un clic : « exclure ».
const FIN_OWN_MAX = 100;
const finPersonRe = /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’.-]+(?: [A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'’.-]+){1,3}$/;
const finNotPersonRe = /^(CARTE|CB|PRLV|PRELEVEMENT|PAIEMENT|ACHAT|RETRAIT|FACTURE|ECHEANCE|SEPA|COTISATION|PAYPAL|ABONNEMENT)\b/i;
const finLooksPerson = r => { const cp = String(r.n || '').split('|')[0].trim(); return finPersonRe.test(cp) && !/\d/.test(cp) && !finNotPersonRe.test(cp); };
const finKey = r => FIN.recKey(r.n) || FIN.norm(r.n) || '';
// mot du relevé qui retrouve toutes les opérations d'un nom (sinon son premier mot, sinon rien)
function finKwFor(rows, key) {
  const ops = rows.filter(r => !r.rule && finKey(r) === key);
  const ok = k => !!k && ops.length > 0 && ops.every(r => FIN.hit(FIN.norm(r.n), FIN.compile(k)));
  if (ok(key)) return key;
  const w = key.split(' ')[0];
  return ok(w) ? w : '';
}
async function finAddOwn(keys, msg) {
  const conf = finConf(), own = (conf.own || []).slice();
  let n = 0;
  keys.forEach(k => { if (k && own.length < FIN_OWN_MAX && !own.some(o => FIN.norm(o) === FIN.norm(k))) { own.push(String(k).slice(0, 40)); n++; } });
  if (!n) { toast(own.length >= FIN_OWN_MAX ? `${FIN_OWN_MAX} noms au maximum` : 'Déjà exclu', 'err'); return; }
  await finSaveConf({ rules: conf.rules, own }, msg(n));
}
function finExcludeGroup(key) {
  const conf = finConf(), ctx = FIN.makeCtx(conf), kw = finKwFor(finRowsFor(ctx, conf), key);
  if (!kw) { toast('Nom trop irrégulier : ajoutez-le à la main dans « Réglages détaillés »', 'err'); return; }
  finAddOwn([kw], () => `« ${FIN.titleCase(kw)} » passe en virements : il ne compte plus dans les dépenses`);
}
function finExcludePersons() {
  const conf = finConf(), ctx = FIN.makeCtx(conf), rows = finRowsFor(ctx, conf), m = FIN.summarizeMany(rows, finSelMonths(), ctx);
  const keys = finPersonGroups(m).map(g => finKwFor(rows, g.k)).filter(Boolean);
  if (!keys.length) { toast('Aucun nom à passer en virements', 'err'); return; }
  finAddOwn(keys, n => `${n} nom${n > 1 ? 's' : ''} passé${n > 1 ? 's' : ''} en virements`);
}
function finIncludeName(i) {
  const conf = finConf(), own = (conf.own || []).slice();
  if (i < 0 || i >= own.length) return;
  const [k] = own.splice(i, 1);
  finSaveConf({ rules: conf.rules, own }, `« ${FIN.titleCase(FIN.norm(k))} » compte de nouveau`);
}
// noms de la catégorie « Autres dépenses » qui ressemblent à des personnes (probablement des virements)
function finPersonGroups(m) {
  const list = m.rows.filter(r => r.cat === 'autre' && !r.rule);
  const byKey = new Map();
  list.forEach(r => { const k = finKey(r); (byKey.get(k) || byKey.set(k, []).get(k)).push(r); });
  return finGroups(list).filter(g => g.k !== '—' && byKey.get(g.k).every(finLooksPerson));
}

// « Ajoutées à la main » : les dépenses qu'on rajoute soi-même (espèces, achat pas encore passé…) ; elles se déduisent de « Il vous reste »
function finExtraBlock(xs, N) {
  // les ajouts d'autres mois : une pastille par mois pour y aller
  const om = Object.keys(xs.other || {}).sort();
  const others = om.length ? `<div class="fd-xother"><span>Aussi sur d'autres mois :</span>${om.slice(0, 8).map(mo => `<button type="button" class="fd-mchip" onclick="finPickMonth('${mo}')" title="Aller à ${esc(FIN.monthLabel(mo).toLowerCase())}">${esc(finMonthShort(mo))} ${mo.slice(2, 4)} · ${xs.other[mo]}</button>`).join('')}${om.length > 8 ? `<small>+${om.length - 8}</small>` : ''}</div>` : '';
  const rows = xs.items.map(({ e, n, total }) => {
    const sel = `<select class="fd-xmo" id="fdXmo-${esc(e.id)}" aria-label="Mois de ${esc(e.label)}" title="Changer le mois de cette dépense" onchange="finExtraMonth('${esc(e.id)}', this.value)">${finMonthOpts(e.month)}</select>`;
    const sub = (e.every ? 'chaque mois depuis ' : '') + sel + (n > 1 ? `<span class="fd-xn"> · × ${n} = <span class="adam-money">${finMoney(total)}</span></span>` : '');
    return `<div class="fd-xrow"><span class="fd-name"><b title="${esc(e.label)}">${esc(e.label)}</b><small>${sub}</small></span>
      <label class="fd-xamt"><input class="fd-xin" id="fdXin-${esc(e.id)}" type="number" step="0.01" min="0" inputmode="decimal" value="${e.amount}" aria-label="Montant : ${esc(e.label)}" onchange="finExtraSet('${esc(e.id)}', this.value)"><span>€</span></label>
      <button type="button" class="act-btn act-del" onclick="finExtraDel('${esc(e.id)}')" title="Supprimer" aria-label="Supprimer ${esc(e.label)}">${svgIc('trash')}</button></div>`;
  }).join('');
  return `<div class="fd-xblock"><div class="fd-xhead"><span><i class="fd-dot extra"></i><b>Ajoutées à la main</b></span>${xs.total > 0 ? `<b class="adam-money fd-xtot">${finMoney(xs.total)}</b>` : ''}</div>
    <p class="fd-xnote">Une dépense pas encore sur vos comptes (espèces, achat à venir…) : déduite de « Il vous reste ».</p>${rows}
    <form class="fd-xform" onsubmit="return finExtraAdd(event)"><input id="fdXLabel" type="text" maxlength="60" autocomplete="off" placeholder="Nom (ex. coiffeur)" aria-label="Nom de la dépense">
      <input id="fdXAmt" type="number" step="0.01" min="0" inputmode="decimal" placeholder="0,00 €" aria-label="Montant en euros">
      <select id="fdXMonth" aria-label="Mois de la dépense" title="Le mois où cette dépense compte" onchange="finXMonthPick(this.value)">${finMonthOpts(finXFormMonth())}</select>
      <button type="submit" class="btn btn-sm btn-primary">${svgIc('plus')}Ajouter</button>
      <label class="fd-xevery"><input type="checkbox" id="fdXEvery"> Chaque mois</label>
      <small class="fd-xhint">Elle compte dans le mois choisi${N > 1 ? ' (par défaut le dernier mois de la période)' : ''} ; avec « Chaque mois », aussi dans tous les suivants.</small></form>${others}</div>`;
}

function finSpendCard(m, I, F, xs) {
  const cats = Object.entries(m.varCat).filter(([, v]) => Math.abs(v) >= 0.005).sort((a, b) => b[1] - a[1]);
  const xb = finExtraBlock(xs, m.N || 1);
  const head = `<div class="fd-card-head"><h4><i class="fd-dot var"></i>Où part le reste</h4><span><b class="adam-money">${finMoney(FIN.r2(m.varExp + xs.total))}</b> <small>hors charges fixes</small></span></div>`;
  if (!cats.length) return `<section class="fd-card fd-spend">${head}${xb}<div class="a-empty">Aucune dépense hors charges fixes lue sur vos comptes pour ${m.N > 1 ? 'cette période' : 'ce mois'}.</div></section>`;
  const room = I > 0 && I - F > 0 ? FIN.r2(I - F) : null;
  const denom = room !== null ? room : m.varExp, denomLbl = room !== null ? 'du reste' : 'des dépenses';
  const max = Math.max(...cats.map(([, v]) => v), 1);
  const rows = cats.map(([c, v]) => {
    const list = m.rows.filter(r => r.cat === c && !r.rule);
    const groups = finGroups(list);
    const body = groups.slice(0, 12).map(g => `<div class="fd-grp"><span class="fd-gl" title="${esc(g.k)}">${esc(FIN.titleCase(g.k).slice(0, 40))}<small>${g.n} opération${g.n > 1 ? 's' : ''} · dernière le ${finDM(g.last)}</small></span>
        <b class="adam-money">${finMoney(g.sum)}</b>
        <span class="fd-acts"><a href="#" class="fd-go" data-q="${esc(g.k)}" onclick="finSearchFor(this.dataset.q);return false" title="Toutes les opérations de ce nom, tous les mois">voir</a>
        <a href="#" class="fd-go fd-ex" data-q="${esc(g.k)}" onclick="finExcludeGroup(this.dataset.q);return false" title="Ce n'est pas une dépense (virement, envoi) : ne plus le compter">exclure</a></span></div>`).join('');
    const more = groups.length > 12 ? `<div class="fd-more">${groups.length - 12} autres noms · <a href="#" data-c="${c}" onclick="finSearchFor('', { cat: this.dataset.c, period: finSelMonths().join(',') });return false">voir les ${list.length} opérations</a></div>` : '';
    return `<details class="fin-sp" data-c="${c}" ontoggle="finToggleCat(this)"${finOpenCats.has(c) ? ' open' : ''}>
      <summary><span class="fd-name"><b>${esc(FIN.CATS[c].label)}</b><small>${list.length} opération${list.length > 1 ? 's' : ''}</small></span>
        <span class="fin-track"><i style="width:${Math.max(2, v / max * 100).toFixed(1)}%"></i></span>
        <span class="fd-amt"><b class="adam-money">${finMoney(v)}</b><small>${finPct(v, denom)} % ${denomLbl}</small></span></summary>
      <div class="fin-sp-list">${body}${more}</div></details>`;
  }).join('');
  const pg = finPersonGroups(m);
  const sugg = pg.length ? `<div class="fd-sugg"><div><b>${pg.length} nom${pg.length > 1 ? 's' : ''} ressemble${pg.length > 1 ? 'nt' : ''} à des personnes</b> (<span class="adam-money">${finMoney(FIN.r2(pg.reduce((s, g) => s + g.sum, 0)))}</span>) : <span class="fd-sn">${esc(pg.slice(0, 5).map(g => FIN.titleCase(g.k)).join(', '))}${pg.length > 5 ? '…' : ''}</span>. Des virements ou des envois ?</div>
      <button type="button" class="btn btn-sm" onclick="finExcludePersons()">Les passer en virements</button></div>` : '';
  return `<section class="fd-card fd-spend">${head}${xb}${sugg}${rows}</section>`;
}

// 4) Après le budget : les virements et envois, qui ne comptent ni dans les entrées ni dans les dépenses
function finTransferCard(m, conf) {
  const own = (conf && conf.own) || [];
  const tr = m.rows.filter(r => r.cat === 'virement');
  if (!tr.length && !own.length) return '';
  const grp = list => {
    const g = new Map();
    list.forEach(r => { const k = finKey(r) || '—'; const e = g.get(k) || g.set(k, { k, n: 0, sum: 0 }).get(k); e.n++; e.sum = FIN.r2(e.sum + Math.abs(r.a)); });
    return [...g.values()].sort((a, b) => b.sum - a.sum);
  };
  const col = (title, list, color, sign) => {
    const gs = grp(list), max = Math.max(...gs.map(g => g.sum), 1);
    return `<div class="fd-tcol"><div class="fd-tt"><span><i class="fd-dot" style="background:${color}"></i>${title}</span><b class="adam-money">${sign}${finMoney(FIN.r2(list.reduce((s, r) => s + Math.abs(r.a), 0)))}</b></div>` +
      (gs.length ? gs.slice(0, 6).map(g => `<div class="fd-trow"><span class="fd-gl" title="${esc(g.k)}">${esc(FIN.titleCase(g.k).slice(0, 34))}<small>${g.n} opération${g.n > 1 ? 's' : ''}</small></span>
        <span class="fin-track"><i style="width:${Math.max(2, g.sum / max * 100).toFixed(1)}%;background:${color}"></i></span><b class="adam-money">${finMoney(g.sum)}</b>
        <a href="#" class="fd-go" data-q="${esc(g.k)}" onclick="finSearchFor(this.dataset.q);return false">voir</a></div>`).join('') + (gs.length > 6 ? `<div class="fd-more">${gs.length - 6} autres noms</div>` : '')
        : `<div class="a-empty">Aucun ${m.N > 1 ? 'sur la période' : 'ce mois-ci'}.</div>`) + '</div>';
  };
  const inR = tr.filter(r => r.a > 0), outR = tr.filter(r => r.a < 0);
  const chips = own.length ? `<div class="fd-own"><span>Comptés comme virements à la main :</span>${own.map((k, i) => `<button type="button" class="fd-chip" onclick="finIncludeName(${i})" title="Recompter ce nom dans les dépenses">${esc(FIN.titleCase(FIN.norm(k)))} ${svgIc('x')}</button>`).join('')}</div>` : '';
  return `<section class="fd-card fd-trf-card"><div class="fd-card-head"><h4><i class="fd-dot xfer"></i>Virements et envois <small>pas comptés dans le budget ci-dessus</small></h4>
      <a href="#" class="fd-go" onclick="finSearchFor('', { cat: 'virement', period: finSelMonths().join(',') });return false">tout voir</a></div>
    <div class="fd-tcols">${col('Reçus', inR, 'var(--v-in)', '+')}${col('Envoyés', outR, 'var(--v-xfer)', '−')}</div>${chips}</section>`;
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

// ── Graphiques ──
// Couleurs (variables CSS --v-*) : bleu = charges fixes, orange = autres dépenses, turquoise = entrées / ce qui reste, rouge = déficit.
const finMonthShort = mo => { const [y, n] = mo.split('-').map(Number); return new Date(Date.UTC(y, n - 1, 1)).toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' }); };
let finLastW = 0;

// graduations « rondes » de l'axe vertical
function finNiceScale(lo, hi) {
  if (hi - lo < 1) hi = lo + 1;
  const raw = (hi - lo) / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(s => s >= raw);
  return { y0: Math.floor(lo / step) * step, y1: Math.ceil(hi / step) * step, step };
}
// barre fine : bout arrondi de 4 px côté données, carré côté ligne de base
function finBarPath(x, top, bottom, w, rTop, rBottom) {
  const h = Math.max(bottom - top, 1.5), t = Math.min(rTop, h / 2, w / 2), b = Math.min(rBottom, h / 2, w / 2), y1 = top + h;
  return `M${x},${top + t}a${t},${t} 0 0 1 ${t},${-t}H${x + w - t}a${t},${t} 0 0 1 ${t},${t}V${y1 - b}a${b},${b} 0 0 1 ${-b},${b}H${x + b}a${b},${b} 0 0 1 ${-b},${-b}Z`;
}
function finGridSvg(y, y0, y1, step, L, W, R) {
  let g = '';
  for (let v = y0, n = 0; v <= y1 + step / 2 && n < 12; v += step, n++) {
    const zero = Math.abs(v) < step / 1000, yy = y(v).toFixed(1);
    g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="${zero ? 'fv-base' : 'a-grid'}"/><text x="${L - 8}" y="${+yy + 4}" text-anchor="end" class="a-axis">${aShort(zero ? 0 : v)}</text>`;
  }
  return g;
}
// info-bulle commune : un élément .adam-tip dans l'hôte, placée au-dessus de la marque
function finBindTip(host, W, items) {
  const tip = host.querySelector('.adam-tip');
  if (!tip) return;
  const show = (it) => { tip.innerHTML = it.html; tip.style.display = ''; tip.style.left = Math.min(Math.max(it.x, 76), W - 76) + 'px'; tip.style.top = Math.max(0, it.y - tip.offsetHeight - 8) + 'px'; };
  const hide = () => { tip.style.display = 'none'; };
  host.querySelectorAll('.fv-hit').forEach((g, i) => {
    g.addEventListener('pointerenter', () => show(items[i]));
    g.addEventListener('pointermove', () => show(items[i]));
    g.addEventListener('focus', () => show(items[i]));
    g.addEventListener('pointerleave', hide);
    g.addEventListener('blur', hide);
  });
}

// 3) Six derniers mois : colonnes = charges fixes + autres dépenses ; point = entrées du mois
function finPickMonth(mo) { finSetMonths([mo]); }
function finPaintTrend(rows, ctx) {
  const selM = finSelMonths(), selSet = new Set(selM);
  let span = 1;                                        // le graphique couvre au moins 6 mois, et toute la période choisie (12 au plus)
  for (let mo = selM[0]; mo < finMonthSel && span < 12; mo = FIN.shift(mo, 1)) span++;
  span = Math.max(6, span);
  const list = [];
  for (let k = span - 1; k >= 0; k--) list.push(FIN.summarize(rows, FIN.shift(finMonthSel, -k), ctx));
  const el = document.getElementById('finTrend');
  if (!list.some(s => s.rows.length)) { el.innerHTML = '<div class="a-empty">Pas encore d\'opérations sur ces mois.</div>'; return; }
  const W = Math.max(280, Math.round(el.clientWidth || 700)), H = 270, L = 46, R = 10, T = 22, B = 32;
  finLastW = el.clientWidth || 0;
  const top = Math.max(...list.map(s => Math.max(s.inc, s.exp)), 1);
  const { y0, y1, step } = finNiceScale(0, top);
  const y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const slot = (W - L - R) / list.length, bw = Math.min(24, slot * 0.5), gap = 2;
  const items = [];
  let g = '';
  list.forEach((s, i) => {
    const cx = L + slot * (i + 0.5), x = cx - bw / 2, on = selSet.has(s.month);
    const fix = s.fixExp, vr = s.varExp, base = y(0);
    let marks = '';
    if (s.rows.length) {
      const yf = y(fix), yv = y(fix + vr);
      if (fix >= 0.005) marks += `<path d="${finBarPath(x, yf, base, bw, vr >= 0.005 ? 0 : 4, 0)}" fill="var(--v-fix)"/>`;
      if (vr >= 0.005) marks += `<path d="${finBarPath(x, yv, fix >= 0.005 ? yf - gap : base, bw, 4, 0)}" fill="var(--v-var)"/>`;
      if (s.inc > 0) marks += `<circle cx="${cx.toFixed(1)}" cy="${y(s.inc).toFixed(1)}" r="5" fill="var(--v-in)" stroke="var(--surface-solid)" stroke-width="2"/>`;
    }
    const tipTop = Math.min(y(Math.max(s.inc, s.exp)), base);
    const row = (col, label, v, dot) => `<div class="fv-trow"><i class="${dot ? 'dot' : 'sw'}" style="background:${col}"></i><span>${label}</span><b>${finMoney(v)}</b></div>`;
    items.push({ x: cx, y: tipTop, html: `<small>${FIN.monthLabel(s.month)}</small>` + (s.rows.length
      ? row('var(--v-in)', 'Entrées', s.inc, 1) + row('var(--v-fix)', 'Charges fixes', fix) + row('var(--v-var)', 'Autres dépenses', vr) +
        `<div class="fv-trow fv-rest"><span>${s.rest < 0 ? 'Déficit' : 'Reste'}</span><b class="${s.rest < 0 ? 'val-neg' : ''}">${finMoney(s.rest)}</b></div>`
      : '<small>rien lu</small>') });
    g += `<g class="fv-hit fv-month${on ? ' on' : ''}${s.rows.length ? '' : ' empty'}" tabindex="0" role="button" aria-label="${FIN.monthLabel(s.month)} : afficher ce mois" aria-pressed="${on}" onclick="finPickMonth('${s.month}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();finPickMonth('${s.month}')}">
      <rect x="${(cx - slot / 2).toFixed(1)}" y="${T - 14}" width="${slot.toFixed(1)}" height="${H - T - B + 14}" fill="transparent"/>${marks}
      <text x="${cx.toFixed(1)}" y="${H - 11}" text-anchor="middle" class="fv-cat${on ? ' on' : ''}">${finMonthShort(s.month)}</text></g>`;
  });
  const table = `<details class="adam-table"><summary>Voir les valeurs mois par mois</summary><div class="table-scroll"><table class="fin-trend"><thead><tr><th>Mois</th><th>Entrées</th><th>Charges fixes</th><th>Autres dépenses</th><th>Reste</th></tr></thead><tbody>` +
    list.map(s => `<tr class="${selSet.has(s.month) ? 'on' : ''}" onclick="finPickMonth('${s.month}')"><td>${esc(FIN.monthLabel(s.month))}${s.rows.length ? '' : ' <small>(rien lu)</small>'}</td>
      <td class="adam-money">${finMoney(s.inc)}</td><td class="adam-money">${finMoney(s.fixExp)}</td><td class="adam-money">${finMoney(s.varExp)}</td><td class="adam-money ${s.rest < 0 ? 'val-neg' : 'val-pos'}">${finMoney(s.rest)}</td></tr>`).join('') + '</tbody></table></div></details>';
  el.innerHTML = `<div class="fv-legend"><span><i class="sw" style="background:var(--v-fix)"></i>Charges fixes</span><span><i class="sw" style="background:var(--v-var)"></i>Autres dépenses</span><span><i class="dot" style="background:var(--v-in)"></i>Entrées du mois</span></div>
    <div class="adam-chart"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" class="a-svg fv-svg" role="group" aria-label="Entrées, charges fixes et autres dépenses des 6 derniers mois">
      ${finGridSvg(y, y0, y1, step, L, W, R)}${g}</svg><div class="adam-tip adam-money" style="display:none"></div></div>${table}`;
  finBindTip(el.querySelector('.adam-chart'), W, items);
}

// les graphiques se mesurent sur la largeur de leur cadre : on les redessine si la fenêtre change nettement de largeur
window.addEventListener('resize', () => {
  const el = document.getElementById('finTrend'), dash = document.getElementById('finDash');
  if (!el || !adamOpen) return;
  clearTimeout(window._finRz);
  window._finRz = setTimeout(() => {
    const w = el.clientWidth, d = dash ? dash.clientWidth : 0;
    if ((w && Math.abs(w - finLastW) > 30) || (d && Math.abs(d - finLastDW) > 30)) { finLastW = w; finLastDW = d; finPaint(); }
  }, 200);
});

// ── Recherche dans toutes les opérations (tous les mois lus, toutes les banques) ──
function finSearchChange() { finLimit = FIN_PAGE; finPaintTx(); }
function finSetType(t) { finType = t; finSearchChange(); }
function finMore() { finLimit += 120; finPaintTx(); }
function finSearchReset() {
  const q = document.getElementById('finSearch'); if (q) q.value = '';
  finType = ''; finCat = ''; finPeriodSel = ''; finSortSel = 'd';
  finSearchChange();
}
// ouvre la recherche déjà réglée (depuis le tableau : « voir » un nom, une catégorie, les virements)
function finSearchFor(q, o) {
  o = o || {};
  const input = document.getElementById('finSearch'); if (input) input.value = q || '';
  finType = o.type || ''; finCat = o.cat || ''; finPeriodSel = o.period || ''; finSortSel = 'd'; finLimit = FIN_PAGE;
  finPaintTx();
  const box = document.getElementById('finTxBox');
  if (box && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function finPaintTx() {
  const list = document.getElementById('finTxList');
  if (!list) return;
  const conf = finConf(), ctx = FIN.makeCtx(conf), rows = finRowsFor(ctx, conf);
  const fmtD = d => `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(2, 4)}`;
  // contrôles : la liste des mois et des catégories n'est refaite que si elle change (sinon un menu ouvert se refermerait)
  const months = [...new Set(rows.map(r => r.d.slice(0, 7)))].sort().reverse();
  const pSet = finPeriodSel ? finPeriodSel.split(',') : [];          // un mois, ou plusieurs séparés par une virgule (depuis le tableau)
  const multi = pSet.length > 1 ? finPeriodSel : '';
  if (finPeriodSel && !multi && !months.includes(finPeriodSel)) months.unshift(finPeriodSel);
  const pSel = document.getElementById('finPeriod'), pKey = months.join() + '|' + multi;
  if (pSel.dataset.k !== pKey) {
    pSel.dataset.k = pKey;
    pSel.innerHTML = '<option value="">Toutes les périodes</option>' + (multi ? `<option value="${multi}">${pSet.length} mois choisis</option>` : '') +
      months.map(mo => `<option value="${mo}">${esc(FIN.monthLabel(mo))}</option>`).join('');
  }
  pSel.value = finPeriodSel;
  const cSel = document.getElementById('finCatSel');
  if (!cSel.options.length) cSel.innerHTML = '<option value="">Toutes les catégories</option>' + Object.entries(FIN.CATS).map(([id, c]) => `<option value="${id}">${esc(c.label)}</option>`).join('');
  cSel.value = finCat;
  document.getElementById('finSort').value = finSortSel;
  document.querySelectorAll('#finTypeSeg button').forEach(b => b.setAttribute('aria-pressed', String((b.dataset.t || '') === finType)));
  const raw = (document.getElementById('finSearch').value || '').trim();
  document.getElementById('finSearchClear').style.visibility = (raw || finType || finCat || finPeriodSel || finSortSel !== 'd') ? 'visible' : 'hidden';

  // chaque mot tapé doit se retrouver (nom, banque, catégorie) ; un nombre cherche aussi dans les montants (« 450 » trouve 450,00 et 450,50)
  const toks = raw.split(/\s+/).filter(Boolean).map(t => ({ n: FIN.norm(t), num: /^\d+([.,]\d{1,2})?$/.test(t) ? t.replace('.', ',') : '' })).filter(t => t.n || t.num);
  const match = r => {
    const hay = FIN.norm(r.n + ' ' + r.acc), cat = FIN.norm(FIN.CATS[r.cat].label).split(' '), amt = Math.abs(r.a).toFixed(2).replace('.', ',');
    // le nom se retrouve n'importe où dans le libellé ; la catégorie seulement par début de mot (« sport » ne trouve pas « transport »)
    return toks.every(t => (t.n && (hay.includes(t.n) || cat.some(w => w.startsWith(t.n)))) || (t.num && amt.startsWith(t.num)));
  };
  finShown = rows.filter(r => (!finType || (finType === 'in' ? r.a > 0 : r.a < 0)) && (!finCat || r.cat === finCat) && (!pSet.length || pSet.includes(r.d.slice(0, 7))) && match(r));
  if (finSortSel === 'a') finShown = finShown.slice().sort((x, y) => Math.abs(y.a) - Math.abs(x.a));

  const sum = document.getElementById('finSearchSum');
  const plus = finShown.filter(r => r.a > 0).reduce((s, r) => s + r.a, 0), minus = finShown.filter(r => r.a < 0).reduce((s, r) => s - r.a, 0);
  if (!finTx.length) { sum.innerHTML = ''; list.innerHTML = '<div class="a-empty">Rien de lu pour l\'instant : utilisez « Lire les opérations ».</div>'; return; }
  sum.innerHTML = `<b>${finShown.length}</b> opération${finShown.length > 1 ? 's' : ''} sur ${finTx.length}` +
    (finShown.length ? ` · entrées <b class="adam-money val-pos">+${finMoney(FIN.r2(plus))}</b> · sorties <b class="adam-money">−${finMoney(FIN.r2(minus))}</b>` : '');
  if (!finShown.length) { list.innerHTML = '<div class="a-empty">Aucune opération ne correspond. Essayez moins de mots, ou « Toutes les périodes ».</div>'; return; }
  const perMonth = {};
  if (finSortSel === 'd') finShown.forEach(r => { const mo = r.d.slice(0, 7), e = perMonth[mo] || (perMonth[mo] = { n: 0, s: 0 }); e.n++; e.s += r.a; });
  let prev = '';
  const shown = finShown.slice(0, finLimit);
  list.innerHTML = shown.map((r, i) => {
    const mo = r.d.slice(0, 7);
    const head = finSortSel === 'd' && mo !== prev ? `<div class="fs-month"><b>${esc(FIN.monthLabel(mo))}</b><small>${perMonth[mo].n} opération${perMonth[mo].n > 1 ? 's' : ''} · <span class="adam-money">${finMoney(FIN.r2(perMonth[mo].s))}</span></small></div>` : '';
    prev = mo;
    return head + `<div class="fin-tx">
      <span class="fin-tx-d">${fmtD(r.d)}</span>
      <span class="fin-tx-n" title="${esc(r.n)}">${esc(r.n) || '—'}<small>${esc(r.acc)}</small></span>
      <span class="fin-chip" style="--c:${FIN.CATS[r.cat].color}">${esc(FIN.CATS[r.cat].label)}</span>
      <b class="adam-money ${r.a < 0 ? '' : 'val-pos'}">${finMoney(r.a)}</b>
      <button class="act-btn" onclick="finRuleFromTx(${i})" title="Créer une ligne fixe à partir de cette opération">${svgIc('plus')}</button>
    </div>`;
  }).join('') + (finShown.length > finLimit ? `<button class="btn btn-sm fs-more" onclick="finMore()">Afficher plus (${finShown.length - finLimit} restantes)</button>` : '');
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
  const own = document.getElementById('finOwn').value.split(/[,;\n]/).map(s => s.trim()).filter(Boolean).slice(0, FIN_OWN_MAX);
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
