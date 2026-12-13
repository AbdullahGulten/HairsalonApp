const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const euro = (n) => `€ ${Number(n || 0).toFixed(2).replace('.', ',')}`;
const today = () => new Date().toLocaleDateString('sv-SE');
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const longDate = (date) => { const s = new Date(`${date}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); return s[0].toUpperCase() + s.slice(1); };
const DAYS = ['Zondag', 'Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag'];
const STATUS = { confirmed: 'Bevestigd', cancelled: 'Geannuleerd', completed: 'Afgerond', no_show: 'Niet verschenen' };

async function api(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.endsWith('/login')) { showLogin(); throw new Error('Niet ingelogd.'); }
  if (!res.ok) { const e = new Error(data.error || 'Er ging iets mis.'); e.status = res.status; throw e; }
  return data;
}
const send = (method, url, body) => api(url, { method, body: body ? JSON.stringify(body) : undefined });

function flash(el, msg, ok = true) {
  el.textContent = msg;
  el.className = `alert ${ok ? 'alert-ok' : 'alert-error'}`;
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), 3500);
}

document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

// ---------- login ----------
function showLogin() {
  $('#login-view').classList.remove('hidden');
  $('#app-view').classList.add('hidden');
  $('#logout').classList.add('hidden');
}
async function showApp() {
  const me = await api('/api/admin/me');
  $('#mail-warning').classList.toggle('hidden', me.mail_configured);
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('#logout').classList.remove('hidden');
  services = await api('/api/admin/services');
  loadAppointments();
}
$('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await send('POST', '/api/admin/login', { password: $('#pw').value });
    $('#pw').value = '';
    showApp();
  } catch (ex) { flash($('#login-error'), ex.message, false); }
});
$('#logout').addEventListener('click', async () => { await send('POST', '/api/admin/logout'); showLogin(); });

// ---------- tabs ----------
const loaders = { appointments: loadAppointments, services: loadServices, schedule: loadSchedule, subscriptions: loadSubscriptions, settings: loadSettings };
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
  document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== t.dataset.tab));
  loaders[t.dataset.tab]();
}));

// ---------- afspraken ----------
let services = [];
let appointments = [];
$('#a-from').value = today();
$('#a-to').value = addDays(today(), 7);
['#a-from', '#a-to', '#a-status'].forEach((s) => $(s).addEventListener('change', loadAppointments));
$('#a-today').addEventListener('click', () => { $('#a-from').value = today(); $('#a-to').value = today(); loadAppointments(); });
$('#a-week').addEventListener('click', () => { $('#a-from').value = today(); $('#a-to').value = addDays(today(), 7); loadAppointments(); });

async function loadAppointments() {
  appointments = await api(`/api/admin/appointments?from=${$('#a-from').value}&to=${$('#a-to').value}`);
  const showAll = $('#a-status').value === 'all';
  const list = appointments.filter((a) => showAll || a.status !== 'cancelled');
  const active = appointments.filter((a) => a.status !== 'cancelled' && a.status !== 'no_show');
  const todayCount = active.filter((a) => a.date === today()).length;
  $('#stats').innerHTML = `
    <div class="card stat"><div class="muted">Afspraken in periode</div><div class="num">${active.length}</div></div>
    <div class="card stat"><div class="muted">Vandaag</div><div class="num">${todayCount}</div></div>
    <div class="card stat"><div class="muted">Verwachte omzet</div><div class="num">${euro(active.reduce((s, a) => s + a.price, 0))}</div></div>
    <div class="card stat"><div class="muted">Geannuleerd</div><div class="num">${appointments.length - active.length}</div></div>`;

  if (!list.length) { $('#appointments').innerHTML = '<p class="muted">Geen afspraken in deze periode.</p>'; return; }
  const byDate = Object.groupBy ? Object.groupBy(list, (a) => a.date) : list.reduce((m, a) => ((m[a.date] ||= []).push(a), m), {});
  $('#appointments').innerHTML = Object.entries(byDate).map(([date, items]) => `
    <h3 class="day-head">${longDate(date)}</h3>
    <div class="table-wrap"><table class="list">
      ${items.map((a) => `
        <tr class="${a.status === 'cancelled' ? 'is-cancelled' : ''}">
          <td style="width:110px"><strong>${a.start}</strong> – ${a.end}</td>
          <td><strong>${esc(a.name)}</strong> ${a.is_subscriber ? '<span class="badge sub">abonnee</span>' : ''}<br>
            <span class="muted">${esc(a.email)}${a.phone ? ' · ' + esc(a.phone) : ''}</span>
            ${a.note ? `<br><span class="muted">“${esc(a.note)}”</span>` : ''}</td>
          <td>${esc(a.service_name)}<br><span class="muted">${a.duration} min · ${euro(a.price)}</span></td>
          <td><span class="badge ${a.status}">${STATUS[a.status] || a.status}</span></td>
          <td class="actions">
            <button class="btn btn-ghost btn-sm" data-edit="${a.id}">Wijzigen</button>
            <button class="btn btn-danger btn-sm" data-del="${a.id}">Verwijderen</button>
          </td>
        </tr>`).join('')}
    </table></div>`).join('');
}

$('#appointments').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  if (edit) openAppt(appointments.find((a) => a.id === Number(edit.dataset.edit)));
  if (del) {
    const a = appointments.find((x) => x.id === Number(del.dataset.del));
    if (!confirm(`Afspraak van ${a.name} op ${a.date} om ${a.start} definitief verwijderen?`)) return;
    const notify = a.status === 'confirmed' && confirm('Wil je de klant een annuleringsmail sturen?');
    await send('DELETE', `/api/admin/appointments/${a.id}?notify=${notify ? 1 : 0}`);
    loadAppointments();
  }
});

let editingAppt = null;
const apptForm = $('#appt-form');
function openAppt(a = null) {
  editingAppt = a;
  apptForm.reset();
  $('#appt-error').classList.add('hidden');
  $('#appt-title').textContent = a ? 'Afspraak wijzigen' : 'Nieuwe afspraak';
  $('#appt-service').innerHTML = services.map((s) => `<option value="${s.id}">${esc(s.name)} (${s.duration} min)${s.active ? '' : ' – inactief'}</option>`).join('');
  if (a) {
    for (const k of ['date', 'start', 'name', 'email', 'phone', 'note', 'status', 'duration', 'price']) apptForm.elements[k].value = a[k] ?? '';
    if (a.service_id && services.some((s) => s.id === a.service_id)) $('#appt-service').value = a.service_id;
  } else {
    apptForm.elements.date.value = today();
    fillServiceDefaults();
  }
  loadAdminSlots();
  $('#appt-dialog').showModal();
}
function fillServiceDefaults() {
  const s = services.find((x) => x.id === Number($('#appt-service').value));
  if (s) { $('#appt-duration').value = s.duration; $('#appt-price').value = s.price; }
}
async function loadAdminSlots() {
  const date = $('#appt-date').value;
  const sid = $('#appt-service').value;
  if (!date || !sid) return;
  const { slots } = await api(`/api/admin/availability?date=${date}&service_id=${sid}&ignore_id=${editingAppt?.id || ''}`);
  $('#appt-slots').innerHTML = slots.length
    ? slots.map((t) => `<button type="button" class="btn btn-ghost btn-sm" data-slot="${t}" style="margin:2px">${t}</button>`).join('')
    : 'Geen vrije tijden (gesloten of volgeboekt). Je kunt wel handmatig een tijd invullen.';
}
$('#appt-service').addEventListener('change', () => { fillServiceDefaults(); loadAdminSlots(); });
$('#appt-date').addEventListener('change', loadAdminSlots);
$('#appt-slots').addEventListener('click', (e) => { const b = e.target.closest('[data-slot]'); if (b) $('#appt-start').value = b.dataset.slot; });
$('#a-new').addEventListener('click', () => openAppt());

apptForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(apptForm));
  body.notify = apptForm.elements.notify.checked;
  const save = (force) => editingAppt
    ? send('PUT', `/api/admin/appointments/${editingAppt.id}`, { ...body, force })
    : send('POST', '/api/admin/appointments', { ...body, force });
  try {
    try { await save(false); } catch (ex) {
      if (ex.status === 409 && confirm(`${ex.message}\nToch opslaan (dubbel boeken)?`)) await save(true);
      else throw ex;
    }
    $('#appt-dialog').close();
    loadAppointments();
  } catch (ex) { flash($('#appt-error'), ex.message, false); }
});

// ---------- generieke bewerk-dialoog ----------
let editHandler = null;
function openEdit(title, fields, values, onSave) {
  $('#edit-title').textContent = title;
  $('#edit-error').classList.add('hidden');
  $('#edit-fields').innerHTML = fields.map((f) => f.type === 'checkbox'
    ? `<label class="check field"><input type="checkbox" name="${f.name}" ${values[f.name] ?? true ? 'checked' : ''}> ${f.label}</label>`
    : `<div class="field"><label>${f.label}</label><input name="${f.name}" type="${f.type || 'text'}" ${f.attrs || ''} value="${esc(values[f.name] ?? '')}"></div>`).join('');
  editHandler = onSave;
  $('#edit-dialog').showModal();
}
$('#edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const body = Object.fromEntries(new FormData(form));
  form.querySelectorAll('input[type=checkbox]').forEach((c) => { body[c.name] = c.checked; });
  try { await editHandler(body); $('#edit-dialog').close(); } catch (ex) { flash($('#edit-error'), ex.message, false); }
});

// ---------- behandelingen ----------
const SERVICE_FIELDS = [
  { name: 'name', label: 'Naam' },
  { name: 'description', label: 'Omschrijving' },
  { name: 'duration', label: 'Duur (minuten)', type: 'number', attrs: 'min="5" step="5"' },
  { name: 'price', label: 'Prijs (€)', type: 'number', attrs: 'min="0" step="0.5"' },
  { name: 'sort', label: 'Volgorde', type: 'number' },
  { name: 'active', label: 'Zichtbaar voor klanten', type: 'checkbox' },
];
async function loadServices() {
  services = await api('/api/admin/services');
  $('#services').innerHTML = `<tr><th>Naam</th><th>Duur</th><th>Prijs</th><th>Status</th><th></th></tr>` + services.map((s) => `
    <tr><td><strong>${esc(s.name)}</strong><br><span class="muted">${esc(s.description)}</span></td>
      <td>${s.duration} min</td><td>${euro(s.price)}</td>
      <td><span class="badge ${s.active ? 'actief' : ''}">${s.active ? 'Zichtbaar' : 'Verborgen'}</span></td>
      <td class="actions"><button class="btn btn-ghost btn-sm" data-edit="${s.id}">Wijzigen</button>
        <button class="btn btn-danger btn-sm" data-del="${s.id}">Verwijderen</button></td></tr>`).join('');
}
$('#s-new').addEventListener('click', () => openEdit('Nieuwe behandeling', SERVICE_FIELDS, { duration: 30, price: 0, sort: services.length + 1 },
  async (b) => { await send('POST', '/api/admin/services', b); loadServices(); }));
$('#services').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  if (edit) {
    const s = services.find((x) => x.id === Number(edit.dataset.edit));
    openEdit('Behandeling wijzigen', SERVICE_FIELDS, { ...s, active: !!s.active }, async (b) => { await send('PUT', `/api/admin/services/${s.id}`, b); loadServices(); });
  }
  if (del && confirm('Behandeling verwijderen? Bestaande afspraken blijven bewaard.')) {
    await send('DELETE', `/api/admin/services/${del.dataset.del}`);
    loadServices();
  }
});

// ---------- tijdvakken ----------
async function loadSchedule() {
  const data = await api('/api/admin/schedule');
  $('#slot-interval').value = String(data.slot_interval);
  $('#days-ahead').value = data.days_ahead;
  $('#min-notice').value = data.min_notice_minutes;
  $('#schedule').innerHTML = `<div class="sched-row muted" style="font-size:.8rem"><span>Dag</span><span>Open</span><span>Van</span><span>Tot</span><span>Pauze van</span><span>Pauze tot</span></div>` +
    [1, 2, 3, 4, 5, 6, 0].map((d) => {
      const day = data.schedule[d] || { closed: true };
      return `<div class="sched-row" data-day="${d}">
        <strong>${DAYS[d]}</strong>
        <label class="check"><input type="checkbox" data-k="openDay" ${day.closed ? '' : 'checked'}> open</label>
        <input type="time" data-k="open" value="${day.open || '09:00'}">
        <input type="time" data-k="close" value="${day.close || '18:00'}">
        <input type="time" data-k="breakStart" value="${day.breakStart || ''}">
        <input type="time" data-k="breakEnd" value="${day.breakEnd || ''}">
      </div>`;
    }).join('');
  const rows = data.closed_days;
  $('#closed-days').innerHTML = rows.length
    ? rows.map((r) => `<tr><td>${longDate(r.date)}</td><td class="muted">${esc(r.reason)}</td>
        <td class="actions"><button class="btn btn-danger btn-sm" data-del-closed="${r.date}">Verwijderen</button></td></tr>`).join('')
    : '<tr><td class="muted">Geen gesloten dagen gepland.</td></tr>';
}
$('#save-schedule').addEventListener('click', async () => {
  const schedule = {};
  document.querySelectorAll('[data-day]').forEach((row) => {
    const v = (k) => row.querySelector(`[data-k=${k}]`);
    schedule[row.dataset.day] = v('openDay').checked
      ? { open: v('open').value, close: v('close').value, breakStart: v('breakStart').value, breakEnd: v('breakEnd').value }
      : { closed: true };
  });
  try {
    await send('PUT', '/api/admin/schedule', {
      schedule, slot_interval: $('#slot-interval').value, days_ahead: $('#days-ahead').value, min_notice_minutes: $('#min-notice').value,
    });
    flash($('#schedule-msg'), 'Opgeslagen.');
  } catch (ex) { flash($('#schedule-msg'), ex.message, false); }
});
$('#add-closed').addEventListener('click', async () => {
  try {
    await send('POST', '/api/admin/closed-days', { date: $('#closed-date').value, reason: $('#closed-reason').value });
    $('#closed-date').value = ''; $('#closed-reason').value = '';
    loadSchedule();
  } catch (ex) { alert(ex.message); }
});
$('#closed-days').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-del-closed]');
  if (b) { await send('DELETE', `/api/admin/closed-days/${b.dataset.delClosed}`); loadSchedule(); }
});

// ---------- abonnementen ----------
const PLAN_FIELDS = [
  { name: 'name', label: 'Naam' },
  { name: 'description', label: 'Omschrijving' },
  { name: 'price', label: 'Prijs per maand (€)', type: 'number', attrs: 'min="0" step="0.5"' },
  { name: 'cuts_per_month', label: 'Aantal behandelingen per maand (99 = onbeperkt)', type: 'number', attrs: 'min="1"' },
  { name: 'active', label: 'Zichtbaar op de website', type: 'checkbox' },
];
let plans = [];
let subscribers = [];
async function loadSubscriptions() {
  [plans, subscribers] = await Promise.all([api('/api/admin/plans'), api('/api/admin/subscribers')]);
  $('#plans').innerHTML = `<tr><th>Naam</th><th>Prijs</th><th>Per maand</th><th>Status</th><th></th></tr>` + (plans.map((p) => `
    <tr><td><strong>${esc(p.name)}</strong><br><span class="muted">${esc(p.description)}</span></td>
      <td>${euro(p.price)}</td><td>${p.cuts_per_month >= 99 ? 'Onbeperkt' : p.cuts_per_month + 'x'}</td>
      <td><span class="badge ${p.active ? 'actief' : ''}">${p.active ? 'Zichtbaar' : 'Verborgen'}</span></td>
      <td class="actions"><button class="btn btn-ghost btn-sm" data-edit-plan="${p.id}">Wijzigen</button>
        <button class="btn btn-danger btn-sm" data-del-plan="${p.id}">Verwijderen</button></td></tr>`).join('') ||
    '<tr><td class="muted" colspan="5">Nog geen abonnementen. Zonder abonnementen wordt het blok op de website verborgen.</td></tr>');

  const mrr = subscribers.filter((s) => s.status === 'actief').reduce((t, s) => t + (s.plan_price || 0), 0);
  $('#subscribers').innerHTML = `<tr><th>Klant</th><th>Abonnement</th><th>Bezoeken deze maand</th><th>Status <span class="muted">(maandomzet ${euro(mrr)})</span></th><th></th></tr>` +
    (subscribers.map((s) => `
    <tr><td><strong>${esc(s.name)}</strong><br><span class="muted">${esc(s.email)}${s.phone ? ' · ' + esc(s.phone) : ''}</span></td>
      <td>${esc(s.plan_name || '–')}<br><span class="muted">${s.plan_price != null ? euro(s.plan_price) + '/mnd' : ''}</span></td>
      <td>${s.visits_this_month} / ${s.cuts_per_month >= 99 ? '∞' : s.cuts_per_month ?? '–'}</td>
      <td><select data-sub-status="${s.id}" style="width:auto">
        ${['aangevraagd', 'actief', 'gepauzeerd', 'gestopt'].map((st) => `<option ${st === s.status ? 'selected' : ''}>${st}</option>`).join('')}
      </select>${s.start_date ? `<br><span class="muted" style="font-size:.8rem">sinds ${s.start_date}</span>` : ''}</td>
      <td class="actions"><button class="btn btn-danger btn-sm" data-del-sub="${s.id}">Verwijderen</button></td></tr>`).join('') ||
    '<tr><td class="muted" colspan="5">Nog geen abonnees.</td></tr>');
}
$('#p-new').addEventListener('click', () => openEdit('Nieuw abonnement', PLAN_FIELDS, { cuts_per_month: 1 },
  async (b) => { await send('POST', '/api/admin/plans', b); loadSubscriptions(); }));
$('#plans').addEventListener('click', async (e) => {
  const edit = e.target.closest('[data-edit-plan]');
  const del = e.target.closest('[data-del-plan]');
  if (edit) {
    const p = plans.find((x) => x.id === Number(edit.dataset.editPlan));
    openEdit('Abonnement wijzigen', PLAN_FIELDS, { ...p, active: !!p.active }, async (b) => { await send('PUT', `/api/admin/plans/${p.id}`, b); loadSubscriptions(); });
  }
  if (del && confirm('Abonnement verwijderen?')) { await send('DELETE', `/api/admin/plans/${del.dataset.delPlan}`); loadSubscriptions(); }
});
$('#subscribers').addEventListener('change', async (e) => {
  const sel = e.target.closest('[data-sub-status]');
  if (!sel) return;
  const notify = confirm(`Status wijzigen naar "${sel.value}". Klant hierover mailen?`);
  await send('PUT', `/api/admin/subscribers/${sel.dataset.subStatus}`, { status: sel.value, notify });
  loadSubscriptions();
});
$('#subscribers').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del-sub]');
  if (del && confirm('Abonnee verwijderen?')) { await send('DELETE', `/api/admin/subscribers/${del.dataset.delSub}`); loadSubscriptions(); }
});

// ---------- instellingen & mail ----------
async function loadSettings() {
  const [s, log] = await Promise.all([api('/api/admin/settings'), api('/api/admin/mail-log')]);
  const f = $('#settings-form');
  for (const k of Object.keys(s)) if (f.elements[k]) f.elements[k].value = s[k];
  if (!$('#test-to').value) $('#test-to').value = s.barber_email;
  $('#mail-log').innerHTML = log.length
    ? log.map((m) => `<tr><td class="muted" style="white-space:nowrap">${esc(m.created_at)}</td><td>${esc(m.recipient)}<br><span class="muted">${esc(m.subject)}</span></td>
        <td><span class="badge ${m.status}" title="${esc(m.error)}">${esc(m.status)}</span></td></tr>`).join('')
    : '<tr><td class="muted">Nog geen mails.</td></tr>';
}
$('#settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await send('PUT', '/api/admin/settings', Object.fromEntries(new FormData(e.target))); flash($('#settings-msg'), 'Opgeslagen.'); }
  catch (ex) { flash($('#settings-msg'), ex.message, false); }
});
$('#test-mail').addEventListener('click', async () => {
  try {
    const r = await send('POST', '/api/admin/test-mail', { to: $('#test-to').value });
    alert(r.configured ? 'Testmail verstuurd. Check je inbox (en spam).' : 'SMTP is niet ingesteld: de mail is alleen gelogd.');
    loadSettings();
  } catch (ex) { alert(ex.message); }
});

// ---------- start ----------
showApp().catch(() => showLogin());
