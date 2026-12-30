// « Ajouter à mon agenda » pour une réservation sur place : fichier .ics
// (Apple, Outlook…) et lien Google Agenda. Pur, sans I/O. Aucun nom ni
// téléphone : seulement date, heure, durée et nombre de personnes.

const PLACES = {
  riec: { name: "La Casa Di Nathano", address: "4 Rue des Gentilhommes, 29340 Riec-sur-Bélon" },
  quimperle: { name: "Casa Di Luigi", address: "64 Boulevard de la Gare, 29300 Quimperlé" },
};

const pad = (n) => String(n).padStart(2, "0");

// Heure murale "YYYYMMDDTHHMM00" (gère le passage de minuit).
function stamp(dateISO, minutes) {
  const [y, m, d] = dateISO.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, 0, minutes));
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00`;
}

// Renvoie null si un paramètre est invalide.
export function reservationEvent({ restaurantId, date, startMin, durationMin, party, origin }) {
  const place = PLACES[restaurantId];
  const start = Number(startMin);
  const duration = Number(durationMin) || 90;
  const people = Number(party);
  if (!place || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return null;
  if (!Number.isInteger(start) || start < 0 || start >= 1440) return null;
  if (!Number.isInteger(people) || people < 1 || people > 100) return null;
  if (duration < 15 || duration > 480) return null;
  return {
    uid: `resa-${restaurantId}-${date}-${start}-${people}@casa`,
    title: `Table à ${place.name}`,
    location: place.address,
    details: `Réservation pour ${people} personne${people > 1 ? "s" : ""}.${origin ? ` Modifier ou annuler : ${origin}/reserver` : ""}`,
    start: stamp(date, start),
    end: stamp(date, start + duration),
  };
}

export function googleCalendarUrl(ev) {
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: ev.title,
    dates: `${ev.start}/${ev.end}`,
    ctz: "Europe/Paris",
    location: ev.location,
    details: ev.details,
  });
  return `https://calendar.google.com/calendar/render?${q}`;
}

const icsText = (s) => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

export function icsFile(ev, now = new Date()) {
  const dtstamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Casa//Reservation//FR",
    "BEGIN:VEVENT",
    `UID:${ev.uid}`,
    `DTSTAMP:${dtstamp}`,
    `DTSTART:${ev.start}`,
    `DTEND:${ev.end}`,
    `SUMMARY:${icsText(ev.title)}`,
    `LOCATION:${icsText(ev.location)}`,
    `DESCRIPTION:${icsText(ev.details)}`,
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
