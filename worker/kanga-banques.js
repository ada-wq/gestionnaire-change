// ═══════════════════════════════════════════════════════════
//  KANGA — serveur bancaire (Cloudflare Worker)
//  Lit les soldes des comptes d'Adam via Enable Banking et les sert à « Espace Adam ».
//
//  À configurer dans Cloudflare (aucun secret dans ce fichier) :
//    Secrets   EB_APP_ID       identifiant de l'application Enable Banking
//              EB_PRIVATE_KEY  contenu complet du fichier .pem téléchargé
//              ADAM_TOKEN      mot de passe long choisi par Adam (accès à ce serveur)
//    KV        liaison nommée BANK
//    Cron      0 */6 * * *     (soldes relus automatiquement 4 fois par jour)
//
//  Routes :
//    GET /                         test (jeton requis)
//    GET /start?aspsp=&country=    relier ou renouveler une banque (jeton requis, redirige vers la banque)
//    GET /callback                 retour de la banque (appelé par Enable Banking)
//    GET /balances[?refresh=1]     soldes, état des consentements, historique (jeton requis)
//    GET /remove?key=              oublier une banque (jeton requis)
//    POST /settings                réglages privés d'Adam, ex. montant Youssouf (jeton requis)
// ═══════════════════════════════════════════════════════════

const EB = 'https://api.enablebanking.com';
const APP_URL = 'https://ada-wq.github.io/gestionnaire-change/';
// type de solde préféré : disponible d'abord, comptable ensuite
const BALANCE_ORDER = ['ITAV', 'CLAV', 'XPCD', 'ITBD', 'CLBD', 'OPAV', 'OPBD', 'PRCD', 'VALU', 'OTHR', 'INFO', 'FWAV'];
const MIN_REFRESH_MS = 5 * 60 * 1000;    // une actualisation manuelle au plus toutes les 5 minutes
// DSP2 : sans Adam présent (cron), une banque peut limiter à 4 lectures par jour et par compte
// (erreur ASPSP_RATE_LIMIT_EXCEEDED). On s'arrête à 3 pour garder une marge.
const MAX_UNATTENDED_PER_DAY = 3;
// identifiant de compte exploitable (certaines banques renvoient null, ou il a été stocké en texte « null »)
const validUid = u => typeof u === 'string' && u !== '' && u !== 'null' && u !== 'undefined';

// Opérations bancaires (un enregistrement KV par compte : « tx:<uid> », jamais dans le dépôt GitHub ni dans Firebase)
const TX_MIN_AGE_CRON_MS = 10 * 3600 * 1000;   // lecture automatique : au plus 2 fois par jour et par compte
const TX_MIN_AGE_MANUAL_MS = 2 * 60 * 1000;    // lecture demandée par Adam : au plus toutes les 2 minutes
const TX_WINDOW_DAYS = 400;                    // historique demandé à la première lecture
const TX_SAFE_DAYS = 85;                       // période que toutes les banques acceptent (≈ 90 jours)
const TX_KEEP_DAYS = 800;                      // plus ancien : oublié
const TX_PAGES_MAX = 30;
const txKey = uid => 'tx:' + uid;
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    const url = new URL(req.url);
    try {
      if (url.pathname === '/callback') return await callback(url, env, psuHeaders(req));

      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
      if (!env.ADAM_TOKEN || !safeEqual(token, env.ADAM_TOKEN)) return json({ error: 'Accès refusé' }, 401);

      if (url.pathname === '/start') return await start(url, env);
      if (url.pathname === '/balances') {
        if (url.searchParams.get('refresh') === '1') {
          // on renvoie directement l'état qui vient d'être lu (le stockage KV peut mettre ~1 min à se propager)
          const fresh = await refreshAll(env, psuHeaders(req), null, true);
          return json({ ...(await publicState(env, fresh)), refresh: fresh.info });
        }
        return json(await publicState(env));
      }
      if (url.pathname === '/transactions') return json(await transactionsRoute(url, env, psuHeaders(req)));
      if (url.pathname === '/settings' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const settings = (await env.BANK.get('settings', 'json')) || {};
        if ('youssouf' in body) {
          const v = Number(body.youssouf);
          if (!isFinite(v)) return json({ error: 'Montant invalide' }, 400);
          settings.youssouf = v;
          settings.youssoufNote = String(body.youssoufNote || '').slice(0, 200);
          settings.youssoufAt = new Date().toISOString();
        }
        // autres montants : liste libre { libellé, montant, à retirer (-) ou à ajouter (+) }
        if (Array.isArray(body.others)) {
          settings.others = body.others.slice(0, 30).map(o => ({
            id: String(o.id || crypto.randomUUID()).slice(0, 40),
            label: String(o.label || '').trim().slice(0, 60),
            amount: Number(o.amount) || 0,
            op: o.op === '+' ? '+' : '-',
            at: o.at || new Date().toISOString()
          })).filter(o => o.label);
        }
        // finances perso : règles (revenus attendus, dépenses fixes) et noms servant à repérer mes virements internes
        const onlyFin = body.fin && typeof body.fin === 'object' && !('youssouf' in body) && !Array.isArray(body.others);
        if (body.fin && typeof body.fin === 'object') {
          const f = body.fin;
          settings.fin = {
            rules: (Array.isArray(f.rules) ? f.rules : []).slice(0, 80).map(r => ({
              id: String(r.id || crypto.randomUUID()).slice(0, 40),
              label: String(r.label || '').trim().slice(0, 60),
              kind: r.kind === 'in' ? 'in' : 'out',
              cat: String(r.cat || '').slice(0, 20),
              kw: (Array.isArray(r.kw) ? r.kw : []).slice(0, 8).map(k => String(k).trim().slice(0, 40)).filter(Boolean),
              expected: Math.max(0, Math.round((Number(r.expected) || 0) * 100) / 100),
              day: Math.min(31, Math.max(0, Math.round(Number(r.day) || 0)))
            })).filter(r => r.label && r.kw.length),
            own: (Array.isArray(f.own) ? f.own : []).slice(0, 100).map(k => String(k).trim().slice(0, 40)).filter(Boolean),
            // dépenses ajoutées à la main (hors charges fixes) : déduites de « Il vous reste »
            extras: (Array.isArray(f.extras) ? f.extras : []).slice(0, 60).map(x => ({
              id: String((x && x.id) || crypto.randomUUID()).slice(0, 40),
              label: String((x && x.label) || '').trim().slice(0, 60),
              amount: Math.min(10000000, Math.max(0, Math.round((Number(x && x.amount) || 0) * 100) / 100)),
              month: /^\d{4}-(0[1-9]|1[0-2])$/.test(String(x && x.month)) ? String(x.month) : '',
              every: !!(x && x.every === true)
            })).filter(x => x.label && x.amount > 0 && x.month),
            updatedAt: typeof f.updatedAt === 'string' ? f.updatedAt : new Date().toISOString()
          };
        }
        // date de l'enregistrement : KANGA garde toujours la version la plus récente (le stockage KV
        // peut renvoyer une ancienne version pendant ~1 minute après une écriture)
        if (!onlyFin) settings.updatedAt = typeof body.updatedAt === 'string' ? body.updatedAt : new Date().toISOString();
        await env.BANK.put('settings', JSON.stringify(settings));
        return json(await publicState(env, null, settings));
      }
      if (url.pathname === '/remove') {
        const banks = (await env.BANK.get('banks', 'json')) || {};
        const rmKey = url.searchParams.get('key') || '';
        for (const a of (banks[rmKey] && banks[rmKey].accounts) || []) { try { await env.BANK.delete(txKey(a.uid)); } catch (e) { /* tant pis */ } }
        delete banks[rmKey];
        await env.BANK.put('banks', JSON.stringify(banks));
        return json(await publicState(env));
      }
      return json({ ok: true, service: 'KANGA banques', configured: !!(env.EB_APP_ID && env.EB_PRIVATE_KEY && env.BANK) });
    } catch (e) {
      return json({ error: String((e && e.message) || e) }, 500);
    }
  },

  // déclencheur planifié (cron) : actualisation sans l'utilisateur
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      try { await refreshAll(env, null, null, false); } catch (e) { /* la prochaine fois */ }
      try {
        // opérations : petit budget d'appels (limite de Cloudflare par exécution), comptes les plus anciens d'abord
        const banks = (await env.BANK.get('banks', 'json')) || {};
        await syncTransactions(env, banks, null, { left: 15 }, { minAgeMs: TX_MIN_AGE_CRON_MS }, {});
      } catch (e) { /* la prochaine fois */ }
    })());
  }
};

// ── Relier une banque : demande d'autorisation puis redirection vers la banque ──
async function start(url, env) {
  const aspsp = url.searchParams.get('aspsp');
  const country = (url.searchParams.get('country') || 'FR').toUpperCase();
  if (!aspsp) return json({ error: 'Paramètre aspsp manquant' }, 400);

  // durée d'accès : la plus longue autorisée par la banque, au plus 180 jours
  let seconds = 180 * 86400;
  try {
    const list = await eb(env, `/aspsps?country=${country}&psu_type=personal`);
    const found = (list.aspsps || []).find(a => a.name === aspsp);
    if (found && found.maximum_consent_validity) seconds = Math.min(seconds, found.maximum_consent_validity);
  } catch (e) { /* on garde 180 jours */ }

  const state = crypto.randomUUID();
  await env.BANK.put('state:' + state, JSON.stringify({ aspsp, country }), { expirationTtl: 1800 });
  let r;
  try {
    r = await eb(env, '/auth', {
    method: 'POST',
    body: JSON.stringify({
      // soldes ET opérations demandés explicitement (la valeur par défaut n'est pas documentée)
      access: { balances: true, transactions: true, valid_until: new Date(Date.now() + (seconds - 3600) * 1000).toISOString() },
      aspsp: { name: aspsp, country },
      state,
      redirect_url: url.origin + '/callback',
      psu_type: 'personal'
    })
    });
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 400);
    await noteLink(env, { aspsp, ok: false, step: 'demande', error: msg });
    return backToApp('erreur', aspsp + ' : ' + msg);
  }
  return Response.redirect(r.url, 302);
}

// ── Retour de la banque : ouverture de la session, mémorisation des comptes ──
// Chaque tentative de liaison est notée (succès ou erreur détaillée) pour l'afficher dans Espace Adam
async function noteLink(env, info) {
  await env.BANK.put('lastLink', JSON.stringify({ at: new Date().toISOString(), ...info }));
}

async function callback(url, env, psu) {
  const state = url.searchParams.get('state');
  const st = state ? await env.BANK.get('state:' + state, 'json') : null;
  const aspsp = st ? st.aspsp : '?';
  try {
    return await linkFromCallback(url, env, st, state, psu);
  } catch (e) {
    const msg = String((e && e.message) || e).slice(0, 400);
    await noteLink(env, { aspsp, ok: false, step: 'session', error: msg });
    return backToApp('erreur', aspsp + ' : ' + msg);
  }
}

async function linkFromCallback(url, env, st, state, psu) {
  const err = url.searchParams.get('error');
  if (err) {
    const msg = url.searchParams.get('error_description') || err;
    await noteLink(env, { aspsp: st ? st.aspsp : '?', ok: false, step: 'banque', error: msg });
    return backToApp('erreur', (st ? st.aspsp + ' : ' : '') + msg);
  }
  const code = url.searchParams.get('code');
  if (!code || !st) {
    const msg = !st ? 'Lien expiré ou déjà utilisé (plus de 15 minutes ?) : recommencez depuis Espace Adam.' : 'La banque n\'a pas renvoyé de code d\'autorisation.';
    await noteLink(env, { aspsp: st ? st.aspsp : '?', ok: false, step: 'retour', error: msg, query: url.search.slice(0, 300) });
    return backToApp('erreur', msg);
  }
  await env.BANK.delete('state:' + state);

  const s = await eb(env, '/sessions', { method: 'POST', body: JSON.stringify({ code }) });
  const name = (s.aspsp && s.aspsp.name) || st.aspsp;
  const country = (s.aspsp && s.aspsp.country) || st.country;
  const key = name + '|' + country;
  const banks = (await env.BANK.get('banks', 'json')) || {};
  const rawAccounts = s.accounts || [];
  // un compte sans uid ne peut pas être interrogé (Enable Banking rejette /accounts/undefined/balances) :
  // certaines banques (ex. Société Générale) renvoient parfois un compte fantôme sans identifiant exploitable
  const accounts = rawAccounts.filter(a => validUid(a.uid)).map(a => ({
    uid: a.uid,
    iban: (a.account_id && a.account_id.iban) || '',
    name: a.name || a.product || '',
    currency: a.currency || ''
  }));
  const ignored = rawAccounts.length - accounts.length;
  banks[key] = {
    name, country,
    session_id: s.session_id,
    valid_until: (s.access && s.access.valid_until) || null,
    linkedAt: new Date().toISOString(),
    accounts
  };
  await env.BANK.put('banks', JSON.stringify(banks));
  await noteLink(env, { aspsp: name, ok: true, accounts: accounts.length,
    warning: !accounts.length
      ? 'La banque n\'a renvoyé aucun compte exploitable (vérifiez les comptes cochés lors de l\'accord).'
      : (ignored ? `${ignored} compte(s) renvoyé(s) par la banque sans identifiant exploitable ont été ignorés.` : '') });
  // Adam est présent (il revient de sa banque) : lecture « avec utilisateur », hors quota de 4 par jour
  try { await refreshAll(env, psu, key, false); } catch (e) { /* les soldes viendront à la prochaine actualisation */ }
  return backToApp('ok', name);
}

// ── Lecture des soldes de toutes les banques (ou d'une seule) ──
async function refreshAll(env, psu, onlyKey, manual) {
  const banks = (await env.BANK.get('banks', 'json')) || {};
  const state = (await env.BANK.get('state', 'json')) || { balances: {}, history: [] };
  if (manual && state.refreshedAt && Date.now() - Date.parse(state.refreshedAt) < MIN_REFRESH_MS) {
    const waitSec = Math.ceil((MIN_REFRESH_MS - (Date.now() - Date.parse(state.refreshedAt))) / 1000);
    return { ...state, banks, info: { skipped: true, waitSec } };
  }

  // ménage : comptes fantômes sans identifiant (banque reliée avant le filtre) et leurs anciennes erreurs
  let cleaned = false;
  for (const bank of Object.values(banks)) {
    const kept = (bank.accounts || []).filter(a => validUid(a.uid));
    if (kept.length !== (bank.accounts || []).length) { bank.accounts = kept; cleaned = true; }
  }
  if (cleaned) await env.BANK.put('banks', JSON.stringify(banks));
  for (const k of Object.keys(state.balances)) if (!validUid(k)) delete state.balances[k];

  // compteur des lectures sans Adam présent, remis à zéro chaque jour
  const today = new Date().toISOString().slice(0, 10);
  if (!state.auto || state.auto.d !== today) state.auto = { d: today, n: {} };

  let updated = 0, errors = 0, deferred = 0;
  for (const [key, bank] of Object.entries(banks)) {
    if (onlyKey && key !== onlyKey) continue;
    let session = null;   // lu une seule fois par banque, et seulement en cas d'erreur
    for (const acc of bank.accounts) {
      const prev = state.balances[acc.uid] || {};
      if (!psu) {
        if ((state.auto.n[acc.uid] || 0) >= MAX_UNATTENDED_PER_DAY) { deferred++; continue; }
        state.auto.n[acc.uid] = (state.auto.n[acc.uid] || 0) + 1;
      }
      try {
        const r = await eb(env, `/accounts/${acc.uid}/balances`, {}, psu);
        const list = r.balances || [];
        const pick = BALANCE_ORDER.map(t => list.find(b => b.balance_type === t)).find(Boolean) || list[0];
        if (pick) {
          state.balances[acc.uid] = { amount: Number(pick.balance_amount.amount), currency: pick.balance_amount.currency, type: pick.balance_type, at: new Date().toISOString() };
          updated++;
        } else {
          state.balances[acc.uid] = { ...prev, error: 'Aucun solde renvoyé par la banque', errorAt: new Date().toISOString() };
          errors++;
        }
      } catch (e) {
        // état de l'accord chez Enable Banking (AUTHORIZED, EXPIRED, REVOKED…) : dit si c'est l'accès ou la banque qui bloque
        if (session === null) {
          try { session = String((await eb(env, '/sessions/' + bank.session_id)).status || 'inconnu'); }
          catch (e2) { session = 'illisible (' + String(e2.message).split(' : ').slice(1).join(' : ').slice(0, 120) + ')'; }
        }
        state.balances[acc.uid] = { ...prev, error: String(e.message).slice(0, 500), errorAt: new Date().toISOString(), session };
        errors++;
      }
    }
  }

  state.refreshedAt = new Date().toISOString();
  // historique : un point par jour, total par devise (KANGA convertit en € à l'affichage)
  const byCur = {};
  for (const bank of Object.values(banks)) for (const acc of bank.accounts) {
    const b = state.balances[acc.uid];
    if (b && typeof b.amount === 'number') byCur[b.currency] = (byCur[b.currency] || 0) + b.amount;
  }
  const day = state.refreshedAt.slice(0, 10);
  state.history = (state.history || []).filter(h => h.d !== day).concat([{ d: day, byCur }]).slice(-400);
  await env.BANK.put('state', JSON.stringify(state));
  return { ...state, banks, info: { skipped: false, updated, errors, deferred } };
}

// ── Ce qui est envoyé à KANGA (IBAN masqués) ──
// fresh / freshSettings : données qui viennent d'être lues ou écrites (évite de relire un stockage pas encore propagé)
async function publicState(env, fresh, freshSettings) {
  const banks = (fresh && fresh.banks) || (await env.BANK.get('banks', 'json')) || {};
  const state = fresh || (await env.BANK.get('state', 'json')) || { balances: {}, history: [] };
  return {
    settings: freshSettings || (await env.BANK.get('settings', 'json')) || {},
    lastLink: (await env.BANK.get('lastLink', 'json')) || null,
    refreshedAt: state.refreshedAt || null,
    history: state.history || [],
    banks: Object.entries(banks).map(([key, b]) => ({
      key, name: b.name, country: b.country, valid_until: b.valid_until, linkedAt: b.linkedAt,
      accounts: b.accounts.filter(a => validUid(a.uid)).map(a => ({
        uid: a.uid, name: a.name, currency: a.currency,
        iban: a.iban ? '•••• ' + a.iban.slice(-4) : '',
        ...(state.balances[a.uid] || {})
      }))
    }))
  };
}

// ── Opérations bancaires ──
// Route /transactions[?key=banque][&since=AAAA-MM-JJ][&refresh=1] : renvoie les opérations par compte ;
// avec refresh=1, relit d'abord les banques demandées (une banque par appel : limite d'appels de Cloudflare).
async function transactionsRoute(url, env, psu) {
  const banks = (await env.BANK.get('banks', 'json')) || {};
  const only = url.searchParams.get('key') || '';
  const s = url.searchParams.get('since') || '';
  const since = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : addDays(new Date().toISOString().slice(0, 10), -430);
  const fresh = {};
  let info = null;
  if (url.searchParams.get('refresh') === '1') {
    info = await syncTransactions(env, banks, psu, { left: 28 }, { onlyKey: only, minAgeMs: TX_MIN_AGE_MANUAL_MS }, fresh);
  }
  const accounts = [];
  for (const [key, bank] of Object.entries(banks)) {
    if (only && key !== only) continue;
    for (const acc of bank.accounts || []) {
      if (!validUid(acc.uid)) continue;
      const rec = fresh[acc.uid] || (await env.BANK.get(txKey(acc.uid), 'json')) || {};
      accounts.push({
        key, bank: bank.name, uid: acc.uid, name: acc.name, currency: acc.currency,
        iban: acc.iban ? '•••• ' + acc.iban.slice(-4) : '',
        at: rec.at || null, tried: rec.tried || null, error: rec.error || null,
        truncated: !!rec.truncated, count: (rec.items || []).length,
        items: (rec.items || []).filter(t => t.d >= since)
      });
    }
  }
  return { accounts, info };
}

// Lit les opérations des comptes (tous, ou ceux d'une banque). budget.left = nombre d'appels encore permis.
async function syncTransactions(env, banks, psu, budget, opts, fresh) {
  const res = { synced: 0, skipped: 0, errors: 0 };
  const list = [];
  for (const [key, bank] of Object.entries(banks)) {
    if (opts.onlyKey && key !== opts.onlyKey) continue;
    for (const acc of bank.accounts || []) if (validUid(acc.uid)) list.push(acc);
  }
  for (const acc of list) {
    if (budget.left <= 0) { res.skipped++; continue; }
    const prev = (await env.BANK.get(txKey(acc.uid), 'json')) || null;
    if (prev && prev.tried && Date.now() - Date.parse(prev.tried) < opts.minAgeMs) { res.skipped++; continue; }
    const r = await syncAccountTx(env, acc, prev, psu, budget);
    fresh[acc.uid] = r.rec;
    if (r.ok) res.synced++; else res.errors++;
  }
  return res;
}

async function syncAccountTx(env, acc, prev, psu, budget) {
  const now = new Date().toISOString(), today = now.slice(0, 10);
  const old = prev || { items: [] };
  const last = (old.items || []).reduce((m, t) => (t.d > m ? t.d : m), '');
  const lo = addDays(today, -TX_SAFE_DAYS);
  let attempts;
  if (!last) attempts = [{ from: addDays(today, -TX_WINDOW_DAYS), strategy: 'longest' }, { from: lo }];            // première lecture : le plus d'historique possible
  else if (addDays(last, -15) < lo) attempts = [{ from: addDays(last, -15), strategy: 'longest' }, { from: lo }];   // dernière lecture trop ancienne
  else attempts = [{ from: addDays(last, -15) }];                                                                   // lecture courante : 15 jours de recouvrement

  let got = null, err = null;
  for (const att of attempts) {
    try { got = { att, ...(await fetchTxAll(env, acc.uid, att, psu, budget)) }; err = null; break; }
    catch (e) {
      err = e;
      // seule une période refusée par la banque justifie d'essayer la suivante
      if (!/period|WRONG_TRANSACTIONS|WRONG_REQUEST|\b(400|422)\b/i.test(String(e.message)) || budget.left <= 0) break;
    }
  }
  if (!got) {
    const rec = { ...old, tried: now, error: String((err && err.message) || 'erreur inconnue').slice(0, 300), errorAt: now };
    await env.BANK.put(txKey(acc.uid), JSON.stringify(rec));
    return { rec, ok: false };
  }

  const fetched = got.txs.map(t => compactTx(t, acc.currency)).filter(Boolean);
  let items = old.items || [];
  if (fetched.length) {
    const dates = fetched.map(t => t.d);
    const minD = dates.reduce((m, d) => (d < m ? d : m)), maxD = dates.reduce((m, d) => (d > m ? d : m));
    // la période lue remplace ce qui était stocké pour la même période ; hors période, on garde l'ancien
    items = got.truncated
      ? items.filter(t => t.d < minD || t.d > maxD)
      : items.filter(t => t.d < (minD < got.att.from ? minD : got.att.from));
    items = items.concat(fetched);
  }
  const keepFrom = addDays(today, -TX_KEEP_DAYS);
  items = items.filter(t => t.d >= keepFrom).sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  const rec = { items, at: now, tried: now, error: null, truncated: got.truncated, pending: got.txs.length - fetched.length };
  await env.BANK.put(txKey(acc.uid), JSON.stringify(rec));
  return { rec, ok: true };
}

// Toutes les pages d'une période (continuation_key), dans la limite du budget d'appels
async function fetchTxAll(env, uid, att, psu, budget) {
  const txs = [];
  let key = null, pages = 0;
  do {
    if (budget.left <= 0) return { txs, truncated: true };
    budget.left--;
    const q = { date_from: att.from };
    if (att.strategy) q.strategy = att.strategy;
    if (key) q.continuation_key = key;    // les autres paramètres doivent rester identiques d'une page à l'autre
    const r = await eb(env, `/accounts/${uid}/transactions?` + new URLSearchParams(q), {}, psu);
    txs.push(...(r.transactions || []));
    key = r.continuation_key || null;
    pages++;
  } while (key && pages < TX_PAGES_MAX);
  return { txs, truncated: !!key };
}

// Une opération réduite à l'essentiel : date, montant signé (− = dépense), libellé. Seules les écritures comptabilisées comptent.
function compactTx(t, accCur) {
  if ((t.status || 'BOOK') !== 'BOOK') return null;
  const d = String(t.booking_date || t.value_date || t.transaction_date || '').slice(0, 10);
  const raw = Number(t.transaction_amount && t.transaction_amount.amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !isFinite(raw)) return null;
  const sign = t.credit_debit_indicator === 'DBIT' ? -1 : 1;
  const cp = sign < 0 ? t.creditor : t.debtor;
  const rem = Array.isArray(t.remittance_information) ? t.remittance_information.join(' ') : '';
  const n = [cp && cp.name, rem || t.note].filter(Boolean).join(' | ').replace(/\s+/g, ' ').trim().slice(0, 140);
  const o = { d, a: (Math.round(Math.abs(raw) * 100) / 100) * sign, n };
  const cur = t.transaction_amount.currency;
  if (cur && cur !== accCur) o.c = cur;
  return o;
}

// ── Appels à Enable Banking, signés par un jeton JWT (RS256) ──
async function eb(env, path, opts = {}, psu = null) {
  const r = await fetch(EB + path, {
    ...opts,
    headers: { Authorization: 'Bearer ' + (await makeJwt(env)), 'Content-Type': 'application/json', ...(psu || {}) }
  });
  const text = await r.text();
  let body; try { body = JSON.parse(text); } catch (e) { body = { raw: text }; }
  if (!r.ok) {
    // code (ex. ASPSP_ERROR, ASPSP_RATE_LIMIT_EXCEEDED) et détail : indispensables pour connaître la vraie cause
    const code = body.message && body.error ? ` [${body.error}]` : '';
    const detail = body.detail ? ' ' + (typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail)) : '';
    throw new Error(`Enable Banking ${r.status} sur ${path.split('?')[0]} : ${body.message || body.error || text.slice(0, 200)}${code}${detail}`);
  }
  return body;
}

// le jeton vaut 1 h : on le réutilise (une signature RSA par appel coûterait du temps de calcul à Cloudflare)
let cachedJwt = null;
async function makeJwt(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt && cachedJwt.exp - now > 300) return cachedJwt.token;
  const enc = o => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const data = enc({ typ: 'JWT', alg: 'RS256', kid: env.EB_APP_ID }) + '.' +
               enc({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now, exp: now + 3600 });
  const key = await importPrivateKey(env.EB_PRIVATE_KEY);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data));
  const token = data + '.' + b64url(new Uint8Array(sig));
  cachedJwt = { token, exp: now + 3600 };
  return token;
}

let cachedKey = null;
async function importPrivateKey(pem) {
  if (cachedKey) return cachedKey;
  const isPkcs1 = /BEGIN RSA PRIVATE KEY/.test(pem);
  const b64 = String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  let der = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
  if (isPkcs1) der = pkcs1ToPkcs8(der);
  cachedKey = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  return cachedKey;
}
// Clé au format « RSA PRIVATE KEY » (PKCS#1) : on l'enveloppe en PKCS#8, seul format accepté par WebCrypto
function pkcs1ToPkcs8(pkcs1) {
  const len = n => { if (n < 128) return [n]; const b = []; while (n > 0) { b.unshift(n & 255); n >>= 8; } return [0x80 | b.length, ...b]; };
  const tlv = (tag, content) => [tag, ...len(content.length), ...content];
  const rsaAlgorithm = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  return new Uint8Array(tlv(0x30, [0x02, 0x01, 0x00, ...rsaAlgorithm, ...tlv(0x04, Array.from(pkcs1))]));
}

// ── Outils ──
function b64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function safeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
function psuHeaders(req) {
  const ip = req.headers.get('CF-Connecting-IP');
  const ua = req.headers.get('User-Agent');
  return ip && ua ? { 'Psu-Ip-Address': ip, 'Psu-User-Agent': ua } : null;
}
function backToApp(status, msg) {
  return Response.redirect(APP_URL + '#espace-adam?bank=' + status + '&msg=' + encodeURIComponent(msg), 302);
}
function cors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  return res;
}
function json(obj, status = 200) {
  return cors(new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }));
}
