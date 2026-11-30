// Tests du module Ménage. Lancer : node lib/cleaning.test.mjs
import { parisDayKey, serviceDayKey, canDeleteCleaningPhoto, photosForTaskToday, isTaskDoneToday, cleaningRetentionCutoff, moveTask } from "./cleaning.js";

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) passed++;
  else {
    failed++;
    console.error("  ✗ " + name);
  }
}

// Jour Paris : 23:30 UTC le 30/11 (hiver, UTC+1) = déjà le 01/12 à Paris.
ok(parisDayKey(new Date("2026-11-30T23:30:00Z")) === "2026-12-01", "minuit passé à Paris compte pour le lendemain");
ok(parisDayKey(new Date("2026-11-30T22:30:00Z")) === "2026-11-30", "22:30 UTC = 23:30 Paris, même jour");
// Été (UTC+2)
ok(parisDayKey(new Date("2026-07-14T22:30:00Z")) === "2026-07-15", "heure d'été prise en compte");

// Journée de service : de 4h à 4h (Paris).
ok(serviceDayKey(new Date("2026-11-30T02:59:00Z")) === "2026-11-29", "3h59 Paris = encore la journée d'hier");
ok(serviceDayKey(new Date("2026-11-30T03:00:00Z")) === "2026-11-30", "4h00 Paris = nouvelle journée");
ok(serviceDayKey(new Date("2026-11-30T23:30:00Z")) === "2026-11-30", "00h30 Paris (1er déc.) = encore la journée du 30");
ok(serviceDayKey(new Date("2026-07-15T01:30:00Z")) === "2026-07-14", "été : 3h30 Paris = journée d'hier");
ok(serviceDayKey(new Date("2026-07-15T02:00:00Z")) === "2026-07-15", "été : 4h00 Paris = nouvelle journée");
ok(serviceDayKey(new Date("2026-03-01T00:30:00Z")) === "2026-02-28", "passage de mois");

const now = new Date("2026-11-30T12:00:00Z");
const photos = [
  { id: "a", taskId: "t1", staffId: "s1", takenAt: "2026-11-30T09:00:00Z" },
  { id: "b", taskId: "t1", staffId: "s2", takenAt: "2026-11-30T08:00:00Z" },
  { id: "c", taskId: "t1", staffId: "s1", takenAt: "2026-11-29T09:00:00Z" },
  { id: "d", taskId: "t2", staffId: "s1", takenAt: "2026-11-29T09:00:00Z" },
];

ok(canDeleteCleaningPhoto(photos[0], "s1", now) === true, "salarié : sa photo du jour est supprimable");
ok(canDeleteCleaningPhoto(photos[1], "s1", now) === false, "salarié : pas la photo d'un collègue");
ok(canDeleteCleaningPhoto(photos[2], "s1", now) === false, "salarié : pas une photo d'un jour précédent");
ok(canDeleteCleaningPhoto(photos[0], null, now) === false, "personne identifié : refus");
ok(canDeleteCleaningPhoto(photos[0], "s1", new Date("2026-12-01T03:30:00Z")) === false, "après 4h le lendemain : plus supprimable");
ok(canDeleteCleaningPhoto(photos[0], "s1", new Date("2026-12-01T02:00:00Z")) === true, "avant 4h le lendemain : encore supprimable");
const t1 = photosForTaskToday(photos, "t1", now);
ok(t1.length === 2, "seules les photos du jour comptent");
ok(t1[0].id === "b" && t1[1].id === "a", "triées de la plus ancienne à la plus récente");
ok(isTaskDoneToday(photos, "t1", now) === true, "t1 validée aujourd'hui");
ok(isTaskDoneToday(photos, "t2", now) === false, "t2 : photo d'hier, remise à zéro");
ok(isTaskDoneToday([], "t1", now) === false, "aucune photo = non validée");

const cutoff = cleaningRetentionCutoff(new Date("2026-11-30T12:00:00Z"));
ok(cutoff.toISOString() === "2026-11-23T12:00:00.000Z", "rétention de 7 jours");

const tasks = [
  { id: "x", position: 0 },
  { id: "y", position: 1 },
  { id: "z", position: 2 },
];
const down = moveTask(tasks, "x", 1);
ok(down.length === 2 && down.find((t) => t.id === "x").position === 1 && down.find((t) => t.id === "y").position === 0, "descendre échange deux positions");
ok(moveTask(tasks, "x", -1).length === 0, "déjà en haut : rien à écrire");
ok(moveTask(tasks, "z", 1).length === 0, "déjà en bas : rien à écrire");
ok(moveTask(tasks, "inconnu", 1).length === 0, "tâche inconnue ignorée");

console.log(`${passed} OK, ${failed} échec(s)`);
if (failed) process.exit(1);
