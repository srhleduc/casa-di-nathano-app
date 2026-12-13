// Tests des relevés de températures. Lancer : node lib/temperatures.test.mjs
import { parseTemperature, formatTemperature, isOverLimit, readingsForPointToday, readingsByDay, hasReadingToday, temperatureRetentionCutoff, TEMPERATURE_RETENTION_DAYS } from "./temperatures.js";

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) passed++;
  else {
    failed++;
    console.error("  ✗ " + name);
  }
}

// Saisie
ok(parseTemperature("3") === 3, "entier");
ok(parseTemperature("3,5") === 3.5, "virgule française");
ok(parseTemperature("3.5") === 3.5, "point");
ok(parseTemperature(" 4 °C ") === 4, "avec °C et espaces");
ok(parseTemperature("-18") === -18, "négatif");
ok(parseTemperature("−2,5") === -2.5, "vrai signe moins typographique");
ok(parseTemperature("3,54") === 3.5, "arrondi au dixième");
ok(parseTemperature("") === null, "vide refusé");
ok(parseTemperature("abc") === null, "texte refusé");
ok(parseTemperature("3,5,2") === null, "double virgule refusée");
ok(parseTemperature("99") === null, "hors plage refusé (> 50)");
ok(parseTemperature("-60") === null, "hors plage refusé (< -50)");
ok(parseTemperature(null) === null, "null refusé");
ok(parseTemperature(7.26) === 7.3, "nombre déjà numérique arrondi");

// Affichage
ok(formatTemperature(3.5) === "3,5 °C", "affichage virgule");
ok(formatTemperature(4) === "4 °C", "affichage entier");
ok(formatTemperature(-18) === "-18 °C", "affichage négatif");

// Seuil : égal = accepté
ok(isOverLimit(4, 4) === false, "4 °C pour un seuil de 4 : accepté");
ok(isOverLimit(4.1, 4) === true, "4,1 °C pour un seuil de 4 : signalé");
ok(isOverLimit(2, 4) === false, "2 °C : accepté");
ok(isOverLimit("5.5", "4") === true, "valeurs texte venant de Postgres");

// Journée de service 4h → 4h (Paris, hiver UTC+1)
const now = new Date("2026-12-14T12:00:00Z");
const readings = [
  { id: "a", pointId: "p1", takenAt: "2026-12-14T09:00:00Z" },
  { id: "b", pointId: "p1", takenAt: "2026-12-14T08:00:00Z" },
  { id: "c", pointId: "p1", takenAt: "2026-12-13T09:00:00Z" },
  { id: "d", pointId: "p2", takenAt: "2026-12-14T09:00:00Z" },
  { id: "e", pointId: "p1", takenAt: "2026-12-14T02:30:00Z" }, // 3h30 Paris = journée d'hier
];
const today = readingsForPointToday(readings, "p1", now);
ok(today.length === 2 && today[0].id === "b" && today[1].id === "a", "relevés du jour pour p1, plus ancien d'abord");
ok(!today.some((r) => r.id === "e"), "relevé de 3h30 = encore la journée précédente");
ok(readingsForPointToday(readings, "p2", now).length === 1, "autre point séparé");
ok(hasReadingToday(readings, "p1", now) === true, "point fait aujourd'hui");
ok(hasReadingToday(readings, "p3", now) === false, "point sans relevé");
ok(hasReadingToday(readings, "p1", new Date("2026-12-15T03:30:00Z")) === false, "après 4h le lendemain : à refaire");

const days = readingsByDay(readings, "p1");
ok(days.length === 2 && days[0].day === "2026-12-14" && days[1].day === "2026-12-13", "historique : jours du plus récent au plus ancien");
ok(days[0].readings.length === 2 && days[0].readings[0].id === "a", "historique : 14/12 = 2 relevés, le plus récent d'abord");
ok(days[1].readings.length === 2 && days[1].readings.some((r) => r.id === "e"), "historique : le relevé de 3h30 est rangé dans la journée du 13");

// Rétention
const cutoff = temperatureRetentionCutoff(new Date("2026-12-14T12:00:00Z"));
ok(TEMPERATURE_RETENTION_DAYS === 90, "rétention 90 jours");
ok(cutoff.toISOString() === "2026-09-15T12:00:00.000Z", "date limite = 90 jours avant");

console.log(`${passed} OK, ${failed} échec(s)`);
if (failed > 0) process.exit(1);
