import nodemailer from 'nodemailer';
import { db, getSetting } from './db.js';

const BASE_URL = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

const transporter = process.env.SMTP_HOST
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    })
  : null;

export const mailConfigured = Boolean(transporter);

const logMail = db.prepare('INSERT INTO mail_log (recipient, subject, status, error) VALUES (?, ?, ?, ?)');

export async function sendMail({ to, subject, html, attachments }) {
  if (!to) return;
  if (!transporter) {
    console.log(`[mail niet verzonden – SMTP niet ingesteld] aan: ${to} | ${subject}`);
    logMail.run(to, subject, 'niet ingesteld', '');
    return;
  }
  try {
    await transporter.sendMail({
      from: process.env.MAIL_FROM || process.env.SMTP_USER,
      to,
      subject,
      html,
      attachments,
    });
    logMail.run(to, subject, 'verzonden', '');
  } catch (err) {
    console.error('Mail versturen mislukt:', err.message);
    logMail.run(to, subject, 'mislukt', String(err.message).slice(0, 500));
  }
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function formatDate(date) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('nl-NL', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}

function layout(title, body) {
  const shop = getSetting('shop_name');
  const address = getSetting('address');
  const phone = getSetting('phone');
  return `<!doctype html><html><body style="margin:0;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#1d1d1d">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px"><tr><td align="center">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden">
      <tr><td style="background:#1b1b1b;color:#d8b26e;padding:20px 28px;font-size:20px;font-weight:bold">${esc(shop)}</td></tr>
      <tr><td style="padding:28px">
        <h2 style="margin:0 0 16px;font-size:20px">${esc(title)}</h2>
        ${body}
      </td></tr>
      <tr><td style="padding:16px 28px;background:#faf8f5;color:#777;font-size:12px">${esc(address)} · ${esc(phone)}</td></tr>
    </table>
  </td></tr></table></body></html>`;
}

function apptTable(a) {
  const row = (k, v) => `<tr><td style="padding:6px 0;color:#777;width:120px">${k}</td><td style="padding:6px 0;font-weight:bold">${v}</td></tr>`;
  return `<table cellpadding="0" cellspacing="0" style="width:100%;margin:8px 0 20px;border-top:1px solid #eee;border-bottom:1px solid #eee">
    ${row('Behandeling', esc(a.service_name))}
    ${row('Datum', esc(formatDate(a.date)))}
    ${row('Tijd', `${esc(a.start)} – ${esc(a.end)}`)}
    ${a.price ? row('Prijs', `€ ${Number(a.price).toFixed(2).replace('.', ',')}`) : ''}
  </table>`;
}

function button(href, label) {
  return `<a href="${href}" style="display:inline-block;background:#d8b26e;color:#1b1b1b;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:8px">${label}</a>`;
}

const manageLink = (a) => `${BASE_URL}/afspraak.html?token=${a.token}`;

function icsFor(a) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const dt = (d, t) => `${d.replace(/-/g, '')}T${t.replace(':', '')}00`;
  const shop = getSetting('shop_name');
  const content = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kapper Afspraken//NL', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:afspraak-${a.id}@kapper`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${dt(a.date, a.start)}`,
    `DTEND:${dt(a.date, a.end)}`,
    `SUMMARY:${a.service_name} – ${shop}`,
    `LOCATION:${getSetting('address').replace(/,/g, '\\,')}`,
    `DESCRIPTION:Afspraak beheren: ${manageLink(a)}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  return { filename: 'afspraak.ics', content, contentType: 'text/calendar; charset=utf-8' };
}

export function mailConfirmation(a) {
  return sendMail({
    to: a.email,
    subject: `Bevestiging afspraak ${formatDate(a.date)} om ${a.start}`,
    html: layout('Je afspraak is bevestigd', `
      <p>Hoi ${esc(a.name)},</p>
      <p>Bedankt voor je reservering. Hieronder vind je de details.</p>
      ${apptTable(a)}
      <p>Kun je niet komen? Annuleer dan via onderstaande knop.</p>
      ${button(manageLink(a), 'Afspraak bekijken of annuleren')}
      <p style="color:#777;font-size:13px;margin-top:20px">In de bijlage zit een agenda-bestand zodat je de afspraak direct in je agenda kunt zetten.</p>`),
    attachments: [icsFor(a)],
  });
}

export function mailBarberNew(a) {
  const to = getSetting('barber_email');
  if (!to) return;
  return sendMail({
    to,
    subject: `Nieuwe afspraak: ${a.name} – ${a.date} ${a.start}`,
    html: layout('Nieuwe afspraak ingepland', `
      ${apptTable(a)}
      <p><b>Klant:</b> ${esc(a.name)}<br><b>E-mail:</b> ${esc(a.email)}<br><b>Telefoon:</b> ${esc(a.phone || '-')}</p>
      ${a.note ? `<p><b>Opmerking:</b> ${esc(a.note)}</p>` : ''}
      ${button(`${BASE_URL}/admin.html`, 'Naar beheer')}`),
  });
}

export function mailChanged(a) {
  return sendMail({
    to: a.email,
    subject: `Je afspraak is gewijzigd: ${formatDate(a.date)} om ${a.start}`,
    html: layout('Je afspraak is gewijzigd', `
      <p>Hoi ${esc(a.name)},</p>
      <p>Je afspraak is aangepast. Dit zijn de nieuwe gegevens:</p>
      ${apptTable(a)}
      ${button(manageLink(a), 'Afspraak bekijken')}`),
    attachments: [icsFor(a)],
  });
}

export function mailCancelled(a, byCustomer = false) {
  return sendMail({
    to: a.email,
    subject: `Afspraak geannuleerd: ${formatDate(a.date)} om ${a.start}`,
    html: layout('Je afspraak is geannuleerd', `
      <p>Hoi ${esc(a.name)},</p>
      <p>${byCustomer ? 'Je hebt de volgende afspraak geannuleerd:' : 'Helaas moeten we de volgende afspraak annuleren:'}</p>
      ${apptTable(a)}
      <p>Je kunt altijd een nieuwe afspraak maken.</p>
      ${button(BASE_URL, 'Nieuwe afspraak maken')}`),
  });
}

export function mailBarberCancelled(a) {
  const to = getSetting('barber_email');
  if (!to) return;
  return sendMail({
    to,
    subject: `Geannuleerd door klant: ${a.name} – ${a.date} ${a.start}`,
    html: layout('Afspraak geannuleerd door klant', `${apptTable(a)}<p><b>Klant:</b> ${esc(a.name)} (${esc(a.email)})</p>`),
  });
}

export function mailReminder(a) {
  return sendMail({
    to: a.email,
    subject: `Herinnering: je afspraak ${formatDate(a.date)} om ${a.start}`,
    html: layout('Herinnering aan je afspraak', `
      <p>Hoi ${esc(a.name)},</p>
      <p>Even een herinnering: we zien je binnenkort!</p>
      ${apptTable(a)}
      <p>Lukt het toch niet? Annuleer dan alsjeblieft even, zodat iemand anders je plek kan krijgen.</p>
      ${button(manageLink(a), 'Afspraak bekijken of annuleren')}`),
  });
}

export function mailSubscriptionRequest(sub, plan) {
  const planText = plan ? `${esc(plan.name)} – € ${Number(plan.price).toFixed(2).replace('.', ',')} per maand` : '-';
  const barber = getSetting('barber_email');
  return Promise.all([
    sendMail({
      to: sub.email,
      subject: `Aanvraag abonnement ${plan?.name ?? ''} ontvangen`,
      html: layout('Bedankt voor je aanvraag', `
        <p>Hoi ${esc(sub.name)},</p>
        <p>We hebben je aanvraag voor het abonnement <b>${planText}</b> ontvangen.
        We nemen contact met je op om het abonnement te activeren.</p>`),
    }),
    barber && sendMail({
      to: barber,
      subject: `Nieuwe abonnementsaanvraag: ${sub.name}`,
      html: layout('Nieuwe abonnementsaanvraag', `
        <p><b>Abonnement:</b> ${planText}</p>
        <p><b>Naam:</b> ${esc(sub.name)}<br><b>E-mail:</b> ${esc(sub.email)}<br><b>Telefoon:</b> ${esc(sub.phone || '-')}</p>
        ${button(`${BASE_URL}/admin.html`, 'Naar beheer')}`),
    }),
  ]);
}

export function mailSubscriptionStatus(sub, plan) {
  const labels = { actief: 'is geactiveerd', gepauzeerd: 'is gepauzeerd', gestopt: 'is beëindigd' };
  if (!labels[sub.status]) return;
  return sendMail({
    to: sub.email,
    subject: `Je abonnement ${labels[sub.status]}`,
    html: layout(`Je abonnement ${labels[sub.status]}`, `
      <p>Hoi ${esc(sub.name)},</p>
      <p>Je abonnement <b>${esc(plan?.name ?? '')}</b> ${labels[sub.status]}.</p>
      ${sub.status === 'actief' ? button(BASE_URL, 'Plan je eerste afspraak') : ''}`),
  });
}

export function mailTest(to) {
  return sendMail({ to, subject: 'Testmail afsprakensysteem', html: layout('Het werkt!', '<p>Je mailinstellingen zijn correct.</p>') });
}
