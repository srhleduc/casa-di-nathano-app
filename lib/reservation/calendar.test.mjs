// Lancer : node lib/reservation/calendar.test.mjs
import assert from "node:assert/strict";
import { reservationEvent, googleCalendarUrl, icsFile } from "./calendar.js";

const base = { restaurantId: "riec", date: "2026-12-31", startMin: 1170, durationMin: 90, party: 4, origin: "https://exemple.fr" };
const ev = reservationEvent(base);
assert.equal(ev.start, "20261231T193000");
assert.equal(ev.end, "20261231T210000");
assert.equal(reservationEvent({ ...base, startMin: 1410 }).end, "20270101T010000");
assert.equal(reservationEvent({ ...base, restaurantId: "x" }), null);
assert.equal(reservationEvent({ ...base, date: "demain" }), null);
assert.match(icsFile(ev), /LOCATION:4 Rue des Gentilhommes\\, 29340/);
assert.match(googleCalendarUrl(ev), /dates=20261231T193000%2F20261231T210000/);
console.log("calendar : OK");
