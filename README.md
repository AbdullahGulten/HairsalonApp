# Kapper-afspraken

Website voor een kapper: klanten boeken online, krijgen een bevestiging en een herinnering per mail, en de kapper beheert alles via een beheerpaneel.

## Functies

**Klanten (`/`)**
- Behandeling kiezen (met duur en prijs), dag en vrij tijdstip kiezen, gegevens invullen
- Bevestigingsmail met agenda-bijlage (.ics) en een link om de afspraak te bekijken of te annuleren
- Herinneringsmail X uur van tevoren (instelbaar)
- Optioneel abonnement aanvragen

**Kapper (`/admin.html`)**
- Afspraken: overzicht per dag, nieuwe afspraak toevoegen, wijzigen (tijd, behandeling, status), verwijderen, klant optioneel mailen
- Behandelingen: toevoegen, wijzigen, verbergen, verwijderen
- Tijdvakken: openingstijden en pauze per dag, interval tussen starttijden, hoeveel dagen vooruit, minimale boektijd, gesloten dagen (vakantie)
- Abonnementen: abonnementsvormen beheren, aanvragen goedkeuren, pauzeren of stoppen, bezoeken per maand zien
- Instellingen: salongegevens, je eigen e-mail voor meldingen, herinneringstijd, testmail en maillog

## Starten

Nodig: [Node.js](https://nodejs.org) 22.13 of nieuwer.

```bash
npm install
cp .env.example .env   # vul daarna je wachtwoord en SMTP-gegevens in
npm start
```

Open http://localhost:3000 (beheer: http://localhost:3000/admin.html).

## Testen

```bash
npm test
```

- `test/slots.test.js` test de berekening van vrije tijden (openingstijden, pauze, overlap, minimale boektijd).
- `test/api.test.js` start de server met een lege tijdelijke database en test boeken, dubbel boeken, annuleren, inloggen en de rate limit.

## E-mail instellen

Vul de SMTP-gegevens in `.env` in. Zonder SMTP worden mails alleen gelogd (zichtbaar in Beheer → Instellingen & mail).

- **Gmail**: zet tweestapsverificatie aan, maak een *app-wachtwoord* en gebruik `smtp.gmail.com`, poort `587`.
- **Outlook/Hotmail**: `smtp-mail.outlook.com`, poort `587`.
- Of een maildienst zoals Brevo, Mailgun of de SMTP van je hostingpartij.

## Online zetten

De app is één Node-proces met een SQLite-bestand in `data/`. Te hosten op bijvoorbeeld een VPS, Render, Railway of Fly.io (zorg voor een blijvende schijf voor `data/`). Zet `BASE_URL` op je echte domein zodat links in mails kloppen, en gebruik HTTPS.
