import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

/* =====================================================================
   CONFIG
   ===================================================================== */
const SUPABASE_URL = 'https://vsghtkggffevhsepfggq.supabase.co';
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzZ2h0a2dnZmZldmhzZXBmZ2dxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1MzgzOTQsImV4cCI6MjExMTExNDM5NH0.EjgdAY0zDm_Y-AJaXuW7oHeZcWNJOPZHyhSsH9VF9Zs"; // anon key ONLY. Never the service_role key.

// TODO: change table / column names here if yours differ.
const T = {
  ads: {
    table: 'blogs', id: 'id', title: 'title', description: 'description',
    image: 'image_url', user: 'user_id', payment: 'payment_reference',
    status: 'status', reason: 'rejection_reason', created: 'created_at',
    pending: 'pending', approved: 'approved', rejected: 'rejected',
    tier: 'tier', amount: 'amount_ugx', days: 'duration_days', proofPath: 'payment_proof_path',
  },
  profiles: {
    table: 'profiles', id: 'id', name: 'full_name', username: 'username',
    country: 'country', admin: 'is_admin', verified: 'is_verified', banned: 'is_banned',
  },
  reports: {
    table: 'reports', id: 'id', status: 'status', reason: 'reason', details: 'details',
    target: 'target_id', reporter: 'reporter_id', created: 'created_at',
    open: 'open', resolved: 'resolved', dismissed: 'dismissed',
  },
};

const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* =====================================================================
   HELPERS
   ===================================================================== */
const $ = (s) => document.querySelector(s);
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? esc(u) : '');
const fmtDate = (d) => (d ? new Date(d).toLocaleString() : '');
const shortId = (id) => (id ? String(id).slice(0, 8) : '—');
const empty = (m) => `<p class="empty">${esc(m)}</p>`;
const badge = (text, cls = '') => `<span class="badge ${cls}">${esc(text)}</span>`;

let me = null;          // signed-in, verified admin
let loginMsg = '';      // message shown on the login screen after a forced sign-out
let currentTab = 'ads';
const cache = { users: [] };

function showError(msg) {
  const b = $('#banner');
  b.textContent = msg;
  b.hidden = false;
}
const clearError = () => ($('#banner').hidden = true);

// Throws if Supabase returned an error (RLS block, wrong table/column, etc.)
async function run(promise) {
  const res = await promise;
  if (res.error) throw res.error;
  return res;
}
async function safe(fn) {
  try {
    await fn();
  } catch (e) {
    console.error(e);
    showError(e.message || String(e));
  }
}
async function loadInto(sel, fn) {
  try {
    await fn();
  } catch (e) {
    console.error(e);
    $(sel).innerHTML = empty(`Could not load: ${e.message || e}`);
    showError(e.message || String(e));
  }
}
// Update that also detects "0 rows changed" (what RLS does silently)
async function updateRow(cfg, id, patch) {
  const { data } = await run(sb.from(cfg.table).update(patch).eq(cfg.id, id).select());
  if (!data || data.length === 0) throw new Error('Nothing was updated. Blocked by RLS, or the row no longer exists.');
}

/* =====================================================================
   AUTH
   ===================================================================== */
function showLogin() {
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
  const el = $('#login-error');
  el.textContent = loginMsg;
  el.hidden = !loginMsg;
  loginMsg = '';
}
function showApp() {
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  $('#admin-email').textContent = me.email || '';
}

// Confirms profiles.is_admin === true for this user. Otherwise signs out.
async function verifyAdmin(user) {
  const P = T.profiles;
  const { data, error } = await sb.from(P.table).select(P.admin).eq(P.id, user.id).maybeSingle();
  if (error) loginMsg = `Could not verify admin status: ${error.message}`;
  else if (!data || data[P.admin] !== true) loginMsg = 'Unauthorized: this account is not an admin.';
  else return true;
  await sb.auth.signOut(); // triggers SIGNED_OUT, which shows loginMsg
  return false;
}

async function handleSession(session) {
  if (!session) {
    me = null;
    showLogin();
    return;
  }
  if (me && me.id === session.user.id) return; // token refresh, nothing to do
  if (!(await verifyAdmin(session.user))) return;
  me = session.user;
  showApp();
  await refreshAll();
}

async function signIn(e) {
  e.preventDefault();
  const btn = e.submitter;
  btn.disabled = true;
  const { error } = await sb.auth.signInWithPassword({
    email: $('#email').value.trim(),
    password: $('#password').value,
  });
  btn.disabled = false;
  if (error) {
    const el = $('#login-error');
    el.textContent = error.message;
    el.hidden = false;
  }
}

/* =====================================================================
   DATA + RENDERING
   ===================================================================== */
async function count(cfg, filter) {
  let q = sb.from(cfg.table).select('*', { count: 'exact', head: true });
  if (filter) q = filter(q);
  return (await run(q)).count ?? 0;
}

async function loadKpis() {
  const { ads: A, profiles: P, reports: R } = T;
  const jobs = [
    ['#kpi-pending', count(A, (q) => q.eq(A.status, A.pending))],
    ['#kpi-approved', count(A, (q) => q.eq(A.status, A.approved))],
    ['#kpi-users', count(P)],
    ['#kpi-reports', count(R, (q) => q.eq(R.status, R.open))],
  ];
  const results = await Promise.allSettled(jobs.map((j) => j[1]));
  results.forEach((r, i) => {
    $(jobs[i][0]).textContent = r.status === 'fulfilled' ? r.value : '–';
    if (r.status === 'rejected') showError(`Overview: ${r.reason.message}`);
  });
}

async function profilesById(ids) {
  ids = [...new Set(ids.filter(Boolean))];
  if (!ids.length) return {};
  const P = T.profiles;
  const { data } = await sb.from(P.table).select(`${P.id},${P.name},${P.username}`).in(P.id, ids);
  return Object.fromEntries((data || []).map((p) => [p[P.id], p]));
}
const who = (p, id) => (p ? `${esc(p[T.profiles.name])} (@${esc(p[T.profiles.username])})` : esc(shortId(id)));

/* ---- Ads ---- */
function adCard(a, people) {
  const A = T.ads;
  const st = a[A.status];
  const cls = st === A.approved ? 'ok' : st === A.rejected ? 'bad' : 'warn';
  const img = safeUrl(a[A.image]);
  return `
  <article class="card ${img ? '' : 'noimg'}">
    ${img ? `<img class="thumb" src="${img}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
    <div>
      <h3>${esc(a[A.title] || '(untitled)')} ${badge(st || 'unknown', cls)}</h3>
      <p>${esc(a[A.description])}</p>
      <div class="meta">
        <span>By ${who(people[a[A.user]], a[A.user])}</span>
        <span>${a[A.tier] === 'standard' ? 'Standard (admin)' : 'General'}${a[A.days] ? ` · ${esc(a[A.days])} day(s)` : ''}</span>
        ${a[A.amount] ? `<span>Paid: ${Number(a[A.amount]).toLocaleString()} UGX</span>` : ''}
        ${a[A.payment] ? `<span>Payment ref: ${esc(a[A.payment])}</span>` : ''}
        ${a[A.proofPath] ? `<button class="btn" data-action="ad-proof" data-id="${esc(a[A.proofPath])}">View proof</button>` : ''}
        <span>${fmtDate(a[A.created])}</span>
      </div>
      ${st === A.rejected && a[A.reason] ? `<p class="muted">Reason: ${esc(a[A.reason])}</p>` : ''}
      <div class="actions">
        <button class="btn ok" data-action="ad-approve" data-id="${esc(a[A.id])}" ${st === A.approved ? 'disabled' : ''}>Approve</button>
        <button class="btn bad" data-action="ad-reject" data-id="${esc(a[A.id])}" ${st === A.rejected ? 'disabled' : ''}>Reject</button>
      </div>
    </div>
  </article>`;
}

async function loadAds() {
  const A = T.ads;
  const status = $('#ads-filter').value;
  let q = sb.from(A.table).select('*').order(A.created, { ascending: false }).limit(100);
  if (status !== 'all') q = q.eq(A.status, status);
  const { data } = await run(q);
  const people = await profilesById((data || []).map((a) => a[A.user]));
  $('#ads-list').innerHTML = data.length ? data.map((a) => adCard(a, people)).join('') : empty('No ads found.');
}

/* ---- Users ---- */
function userCard(u) {
  const P = T.profiles;
  const isSelf = u[P.id] === me.id;
  const locked = isSelf || u[P.admin] === true;
  return `
  <article class="card noimg">
    <div>
      <h3>${esc(u[P.name] || '(no name)')} ${u[P.admin] ? badge('admin', 'warn') : ''}
        ${u[P.verified] ? badge('verified', 'ok') : ''} ${u[P.banned] ? badge('banned', 'bad') : ''}</h3>
      <div class="meta">
        <span>@${esc(u[P.username])}</span><span>${esc(u[P.country])}</span><span>ID ${esc(shortId(u[P.id]))}</span>
      </div>
      <div class="actions">
        <button class="btn" data-action="user-verify" data-id="${esc(u[P.id])}">${u[P.verified] ? 'Remove verification' : 'Verify'}</button>
        <button class="btn ${u[P.banned] ? '' : 'bad'}" data-action="user-ban" data-id="${esc(u[P.id])}" ${locked ? 'disabled' : ''}>${u[P.banned] ? 'Unban' : 'Ban'}</button>
      </div>
    </div>
  </article>`;
}

async function loadUsers() {
  const P = T.profiles;
  const term = $('#users-search').value.trim().replace(/[,()%*]/g, '');
  let q = sb.from(P.table).select('*').order(P.name, { ascending: true }).limit(100);
  if (term) q = q.or(`${P.name}.ilike.%${term}%,${P.username}.ilike.%${term}%`);
  const { data } = await run(q);
  cache.users = data || [];
  $('#users-list').innerHTML = cache.users.length ? cache.users.map(userCard).join('') : empty('No users found.');
}

/* ---- Reports ---- */
function reportCard(r, people) {
  const R = T.reports;
  const st = r[R.status];
  const cls = st === R.resolved ? 'ok' : st === R.dismissed ? '' : 'warn';
  const done = st !== R.open;
  return `
  <article class="card noimg">
    <div>
      <h3>${esc(r[R.reason] || 'Report')} ${badge(st || 'unknown', cls)}</h3>
      ${r[R.details] ? `<p>${esc(r[R.details])}</p>` : ''}
      <div class="meta">
        <span>Reporter: ${who(people[r[R.reporter]], r[R.reporter])}</span>
        <span>Target: ${who(people[r[R.target]], r[R.target])}</span>
        <span>${fmtDate(r[R.created])}</span>
      </div>
      <div class="actions">
        <button class="btn ok" data-action="report-resolve" data-id="${esc(r[R.id])}" ${done ? 'disabled' : ''}>Mark resolved</button>
        <button class="btn" data-action="report-dismiss" data-id="${esc(r[R.id])}" ${done ? 'disabled' : ''}>Dismiss</button>
      </div>
    </div>
  </article>`;
}

async function loadReports() {
  const R = T.reports;
  const f = $('#reports-filter').value;
  let q = sb.from(R.table).select('*').order(R.created, { ascending: false }).limit(100);
  if (f !== 'all') q = q.eq(R.status, R[f]);
  const { data } = await run(q);
  const people = await profilesById((data || []).flatMap((r) => [r[R.reporter], r[R.target]]));
  $('#reports-list').innerHTML = data.length ? data.map((r) => reportCard(r, people)).join('') : empty('No reports found.');
}

/* ---- Navigation / refresh ---- */
const loaders = {
  ads: () => loadInto('#ads-list', loadAds),
  users: () => loadInto('#users-list', loadUsers),
  reports: () => loadInto('#reports-list', loadReports),
};

function switchTab(name) {
  currentTab = name;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach((p) => (p.hidden = p.id !== `panel-${name}`));
  loaders[name]();
}

async function refreshAll() {
  clearError();
  await Promise.all([loadKpis(), loaders[currentTab]()]);
}

/* =====================================================================
   MUTATIONS
   ===================================================================== */
async function setAdStatus(id, status, reason) {
  const A = T.ads;
  const patch = { [A.status]: status };
  if (A.reason) patch[A.reason] = status === A.rejected ? reason || null : null;
  await updateRow(A, id, patch);
}

async function toggleUserFlag(id, key) {
  const P = T.profiles;
  const u = cache.users.find((x) => String(x[P.id]) === id);
  if (!u) return;
  const next = !u[P[key]];
  if (key === 'banned' && next && !confirm(`Ban ${u[P.name] || 'this user'}?`)) return;
  await updateRow(P, id, { [P[key]]: next });
}

async function handleAction(action, id) {
  const A = T.ads, R = T.reports;
  clearError();
  switch (action) {
    case 'ad-approve':
      await setAdStatus(id, A.approved);
      break;
    case 'ad-reject': {
      const reason = prompt('Reason for rejection (optional):');
      if (reason === null) return; // cancelled
      await setAdStatus(id, A.rejected, reason.trim());
      break;
    }
    case 'ad-proof': {
      const w = window.open('', '_blank');
      const { data, error } = await sb.storage.from('payment-proofs').createSignedUrl(id, 300);
      if (error) {
        w?.close();
        throw error;
      }
      if (w) w.location.href = data.signedUrl;
      return;
    }
    case 'user-verify':
      await toggleUserFlag(id, 'verified');
      break;
    case 'user-ban':
      await toggleUserFlag(id, 'banned');
      break;
    case 'report-resolve':
      await updateRow(R, id, { [R.status]: R.resolved });
      break;
    case 'report-dismiss':
      await updateRow(R, id, { [R.status]: R.dismissed });
      break;
    default:
      return;
  }
  await refreshAll();
}

/* =====================================================================
   INIT
   ===================================================================== */
function bindEvents() {
  $('#login-form').addEventListener('submit', signIn);
  $('#signout-btn').addEventListener('click', () => sb.auth.signOut());
  $('#refresh-btn').addEventListener('click', () => safe(refreshAll));
  $('#ads-filter').addEventListener('change', () => loaders.ads());
  $('#reports-filter').addEventListener('change', () => loaders.reports());

  let timer;
  $('#users-search').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => loaders.users(), 300);
  });

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (btn && !btn.disabled) safe(() => handleAction(btn.dataset.action, btn.dataset.id));
  });
}

bindEvents();

// Fires once on load (INITIAL_SESSION) and on every sign-in / sign-out.
// Supabase calls are deferred with setTimeout to avoid deadlocking inside the callback.
sb.auth.onAuthStateChange((_event, session) => {
  setTimeout(() => handleSession(session), 0);
});