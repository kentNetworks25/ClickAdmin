import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

/* CONFIG */
const SUPABASE_URL = 'https://vsghtkggffevhsepfggq.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzZ2h0a2dnZmZldmhzZXBmZ2dxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1MzgzOTQsImV4cCI6MjExMTExNDM5NH0.EjgdAY0zDm_Y-AJaXuW7oHeZcWNJOPZHyhSsH9VF9Zs'; // anon key ONLY
const DB_LIMIT_BYTES = 10 * 1024 ** 3; // your plan's database size: 10 GB

const T = { profiles: { table: 'profiles', id: 'id', admin: 'is_admin' } };
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

/* HELPERS */
const $ = (s) => document.querySelector(s);
const fmtNum = (n) => Number(n || 0).toLocaleString();
const fmtBytes = (b) => (b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(1) + ' GB' : (b / 1024 ** 2).toFixed(0) + ' MB');

let me = null;
let loginMsg = '';
let currentView = 'dashboard';

function showError(msg) { const b = $('#banner'); b.textContent = msg; b.hidden = false; }
const clearError = () => ($('#banner').hidden = true);
async function safe(fn) { try { await fn(); } catch (e) { console.error(e); showError(e.message || String(e)); } }

/* AUTH (unchanged logic) */
function showLogin() {
  $('#app-view').hidden = true;
  $('#login-view').hidden = false;
  const el = $('#login-error');
  el.textContent = loginMsg; el.hidden = !loginMsg; loginMsg = '';
}
function showApp() {
  $('#login-view').hidden = true;
  $('#app-view').hidden = false;
  $('#admin-email').textContent = me.email || '';
}
async function verifyAdmin(user) {
  const P = T.profiles;
  const { data, error } = await sb.from(P.table).select(P.admin).eq(P.id, user.id).maybeSingle();
  if (error) loginMsg = `Could not verify admin status: ${error.message}`;
  else if (!data || data[P.admin] !== true) loginMsg = 'Unauthorized: this account is not an admin.';
  else return true;
  await sb.auth.signOut();
  return false;
}
async function handleSession(session) {
  if (!session) { me = null; showLogin(); return; }
  if (me && me.id === session.user.id) return;
  if (!(await verifyAdmin(session.user))) return;
  me = session.user;
  showApp();
  switchView('dashboard');
}
async function signIn(e) {
  e.preventDefault();
  const btn = e.submitter;
  btn.disabled = true;
  const { error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#password').value });
  btn.disabled = false;
  if (error) { const el = $('#login-error'); el.textContent = error.message; el.hidden = false; }
}

/* DASHBOARD */
async function loadDashboard() {
  const { data, error } = await sb.rpc('admin_dashboard_stats');
  if (error) throw error;

  $('#kpi-total').textContent = fmtNum(data.total_users);
  const prev = data.users_30d_ago;
  const d = $('#kpi-total-delta');
  if (prev > 0) {
    const pct = ((data.total_users - prev) / prev) * 100;
    d.textContent = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}% vs last month`;
    d.classList.toggle('down', pct < 0);
  } else d.textContent = '';

  $('#kpi-dau').textContent = fmtNum(data.dau);
  $('#kpi-mau').textContent = fmtNum(data.mau);

  const used = Number(data.db_bytes);
  const pct = Math.min(100, (used / DB_LIMIT_BYTES) * 100);
  $('#db-total').textContent = fmtBytes(DB_LIMIT_BYTES);
  $('#db-used').textContent = fmtBytes(used);
  $('#db-left').textContent = fmtBytes(Math.max(0, DB_LIMIT_BYTES - used));
  $('#db-bar').style.width = pct + '%';
  $('#db-bar').style.background = pct > 85 ? 'var(--bad)' : 'var(--ok)';
  $('#db-pct').textContent = `${pct.toFixed(0)}% of ${fmtBytes(DB_LIMIT_BYTES)} used`;
}

/* NAVIGATION */
const TITLES = {
  dashboard: ['Web Dashboard', 'Here\'s what\'s happening across your platform today.'],
  inbox: ['Click Team Inbox', ''], 'create-blog': ['Create Blog', ''], 'post-blog': ['Post Blog', ''],
  users: ['Users', ''], groups: ['Groups', ''], reports: ['Reports', ''],
  admins: ['Admins and Roles', ''], settings: ['Settings', ''],
};
const loaders = { dashboard: loadDashboard };

async function switchView(name) {
  currentView = name;
  clearError();
  document.querySelectorAll('.nav-item[data-view]').forEach((n) => n.classList.toggle('active', n.dataset.view === name));
  $('#page-title').textContent = TITLES[name][0];
  $('#page-sub').textContent = TITLES[name][1];
  $('#view-dashboard').hidden = name !== 'dashboard';
  $('#view-placeholder').hidden = name === 'dashboard';
  if (loaders[name]) await safe(loaders[name]);
}

/* INIT */
$('#login-form').addEventListener('submit', signIn);
$('#signout-btn').addEventListener('click', () => sb.auth.signOut());
$('#refresh-btn').addEventListener('click', () => switchView(currentView));
$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-view]');
  if (b) switchView(b.dataset.view);
});

sb.auth.onAuthStateChange((_event, session) => {
  setTimeout(() => handleSession(session), 0); // deferred to avoid Supabase callback deadlock
});