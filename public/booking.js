const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const euro = (n) => `€ ${Number(n).toFixed(2).replace('.', ',')}`;
const DAYS = ['Zondag', 'Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag'];
const addDays = (date, n) => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE'); };
const longDate = (date) => { const s = new Date(`${date}T12:00:00`).toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' }); return s[0].toUpperCase() + s.slice(1); };

const state = { info: null, service: null, date: null, time: null };

async function api(url, opts = {}) {
  const res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Er ging iets mis.');
  return data;
}

function setStep(n) {
  $('#step-date').classList.toggle('hidden', n < 2);
  $('#step-details').classList.toggle('hidden', n < 3);
  document.querySelectorAll('[data-pill]').forEach((p) => {
    const i = Number(p.dataset.pill);
    p.classList.toggle('active', i === n);
    p.classList.toggle('done', i < n);
  });
}

function renderServices() {
  $('#services').innerHTML = state.info.services.map((s) => `
    <button class="card option ${state.service?.id === s.id ? 'selected' : ''}" data-service="${s.id}">
      <h3>${esc(s.name)}</h3>
      <div class="muted">${esc(s.description)}</div>
      <div class="meta"><span class="muted">${s.duration} min</span><span class="price">${euro(s.price)}</span></div>
    </button>`).join('') || '<p class="muted">Er zijn nog geen behandelingen beschikbaar.</p>';
}

function renderDates() {
  const { today, days_ahead, schedule, closed_days } = state.info;
  let html = '';
  for (let i = 0; i <= days_ahead; i++) {
    const date = addDays(today, i);
    const d = new Date(`${date}T12:00:00`);
    const closed = schedule[d.getDay()]?.closed || closed_days.includes(date);
    html += `<button class="date-btn ${state.date === date ? 'selected' : ''}" data-date="${date}" ${closed ? 'disabled title="Gesloten"' : ''}>
      <small>${d.toLocaleDateString('nl-NL', { weekday: 'short' })}</small>
      <strong>${d.getDate()}</strong>
      <small>${d.toLocaleDateString('nl-NL', { month: 'short' })}</small>
    </button>`;
  }
  $('#dates').innerHTML = html;
}

async function loadSlots() {
  const wrap = $('#slots-wrap');
  wrap.innerHTML = '<p class="muted">Beschikbare tijden laden…</p>';
  try {
    const { slots } = await api(`/api/availability?date=${state.date}&service_id=${state.service.id}`);
    wrap.innerHTML = slots.length
      ? `<div class="slots">${slots.map((t) => `<button class="slot ${state.time === t ? 'selected' : ''}" data-time="${t}">${t}</button>`).join('')}</div>`
      : '<p class="muted">Geen tijden meer beschikbaar op deze dag. Probeer een andere dag.</p>';
  } catch (e) {
    wrap.innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`;
  }
}

function renderSummary() {
  const s = state.service;
  $('#summary').innerHTML = `
    <div><span class="muted">Behandeling</span><span>${esc(s.name)}</span></div>
    <div><span class="muted">Datum</span><span>${longDate(state.date)}</span></div>
    <div><span class="muted">Tijd</span><span>${state.time}</span></div>
    <div><span class="muted">Duur</span><span>${s.duration} min</span></div>
    <div><span class="muted">Prijs</span><span style="color:var(--gold);font-weight:600">${euro(s.price)}</span></div>`;
}

$('#services').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-service]');
  if (!btn) return;
  state.service = state.info.services.find((s) => s.id === Number(btn.dataset.service));
  state.time = null;
  renderServices();
  renderDates();
  setStep(2);
  if (state.date) loadSlots();
  $('#step-date').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('#dates').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-date]');
  if (!btn || btn.disabled) return;
  state.date = btn.dataset.date;
  state.time = null;
  setStep(2);
  renderDates();
  loadSlots();
});

$('#slots-wrap').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-time]');
  if (!btn) return;
  state.time = btn.dataset.time;
  document.querySelectorAll('.slot').forEach((b) => b.classList.toggle('selected', b === btn));
  renderSummary();
  setStep(3);
  $('#step-details').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('#change-btn').addEventListener('click', () => {
  setStep(2);
  $('#step-service').scrollIntoView({ behavior: 'smooth' });
});

$('#details-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#form-error');
  err.classList.add('hidden');
  const form = new FormData(e.target);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const { appointment } = await api('/api/appointments', {
      method: 'POST',
      body: JSON.stringify({ ...Object.fromEntries(form), service_id: state.service.id, date: state.date, start: state.time }),
    });
    $('#booking').classList.add('hidden');
    document.querySelector('.steps').classList.add('hidden');
    $('#booking-done').classList.remove('hidden');
    $('#done-text').textContent = `${appointment.service_name} op ${longDate(appointment.date).toLowerCase()} om ${appointment.start}.`;
    $('#boeken').scrollIntoView({ behavior: 'smooth' });
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
    if (/niet meer beschikbaar/.test(ex.message)) { state.time = null; loadSlots(); }
  } finally {
    btn.disabled = false;
  }
});

// ---------- abonnementen ----------
let selectedPlan = null;
function renderPlans() {
  const plans = state.info.plans;
  $('#abonnementen').classList.toggle('hidden', plans.length === 0);
  $('#plans').innerHTML = plans.map((p) => `
    <div class="card plan">
      <h3 style="font-family:inherit">${esc(p.name)}</h3>
      <div class="amount">${euro(p.price)} <small>/ maand</small></div>
      <p class="muted">${esc(p.description)}</p>
      <button class="btn btn-ghost" data-plan="${p.id}">Kies ${esc(p.name)}</button>
    </div>`).join('');
}

$('#plans').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-plan]');
  if (!btn) return;
  selectedPlan = state.info.plans.find((p) => p.id === Number(btn.dataset.plan));
  $('#plan-title').textContent = `Abonnement ${selectedPlan.name}`;
  $('#plan-desc').textContent = `${euro(selectedPlan.price)} per maand – ${selectedPlan.description}`;
  $('#plan-form').reset();
  $('#plan-error').classList.add('hidden');
  $('#plan-ok').classList.add('hidden');
  $('#plan-submit').classList.remove('hidden');
  $('#plan-dialog').showModal();
});

$('#plan-dialog [data-close]').addEventListener('click', () => $('#plan-dialog').close());

$('#plan-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#plan-error').classList.add('hidden');
  try {
    await api('/api/subscriptions', {
      method: 'POST',
      body: JSON.stringify({ ...Object.fromEntries(new FormData(e.target)), plan_id: selectedPlan.id }),
    });
    $('#plan-ok').classList.remove('hidden');
    $('#plan-submit').classList.add('hidden');
  } catch (ex) {
    $('#plan-error').textContent = ex.message;
    $('#plan-error').classList.remove('hidden');
  }
});

// ---------- openingstijden & init ----------
function renderHours() {
  const { schedule } = state.info;
  const todayIdx = new Date().getDay();
  $('#hours').innerHTML = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const day = schedule[d];
    const text = !day || day.closed ? 'Gesloten' : `${day.open} – ${day.close}`;
    return `<tr class="${d === todayIdx ? 'today' : ''}"><td>${DAYS[d]}</td><td>${text}</td></tr>`;
  }).join('');
}

(async function init() {
  try {
    state.info = await api('/api/info');
  } catch (e) {
    $('#services').innerHTML = `<div class="alert alert-error">${esc(e.message)}</div>`;
    return;
  }
  document.title = `Afspraak maken – ${state.info.shop_name}`;
  document.querySelectorAll('[data-shop-name]').forEach((el) => { el.textContent = state.info.shop_name; });
  document.querySelectorAll('[data-address]').forEach((el) => { el.textContent = state.info.address; });
  document.querySelectorAll('[data-phone]').forEach((el) => { el.textContent = state.info.phone; });
  $('#year').textContent = new Date().getFullYear();
  renderServices();
  renderPlans();
  renderHours();
})();
