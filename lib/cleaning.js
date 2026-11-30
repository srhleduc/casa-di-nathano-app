// Logique pure du module Ménage (testée dans lib/cleaning.test.mjs).

export const CLEANING_PHOTO_RETENTION_DAYS = 7;

const PARIS_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// Jour calendaire « AAAA-MM-JJ » à l'heure de Paris, quel que soit le fuseau
// de la tablette. Pour la journée de ménage (4h → 4h), voir serviceDayKey.
export function parisDayKey(date) {
  return PARIS_DAY.format(date instanceof Date ? date : new Date(date));
}

// Une « journée » de ménage va de 4h à 4h (un service qui finit tard dans la
// nuit appartient encore à la journée précédente) : la checklist repart à zéro
// à 4h du matin, heure de Paris.
export const SERVICE_DAY_START_HOUR = 4;

const PARIS_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

// Clé « AAAA-MM-JJ » de la journée de service d'un instant : avant 4h à Paris,
// on est encore sur le jour précédent.
export function serviceDayKey(date) {
  const parts = Object.fromEntries(PARIS_PARTS.formatToParts(date instanceof Date ? date : new Date(date)).map((p) => [p.type, p.value]));
  const day = new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)));
  if (Number(parts.hour) < SERVICE_DAY_START_HOUR) day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

// Un salarié ne peut supprimer que SA photo, et seulement pendant la journée
// de service en cours.
export function canDeleteCleaningPhoto(photo, staffId, now = new Date()) {
  return Boolean(photo && staffId && photo.staffId === staffId && serviceDayKey(photo.takenAt) === serviceDayKey(now));
}

// Photos prises pendant la journée de service en cours pour une tâche, plus ancienne d'abord.
export function photosForTaskToday(photos, taskId, now = new Date()) {
  const today = serviceDayKey(now);
  return photos
    .filter((p) => p.taskId === taskId && serviceDayKey(p.takenAt) === today)
    .sort((a, b) => new Date(a.takenAt) - new Date(b.takenAt));
}

// Une tâche est validée aujourd'hui dès qu'elle a au moins une photo du jour.
export function isTaskDoneToday(photos, taskId, now = new Date()) {
  return photosForTaskToday(photos, taskId, now).length > 0;
}

// Date limite de conservation : au-delà, la photo doit être supprimée.
export function cleaningRetentionCutoff(now = new Date()) {
  return new Date(now.getTime() - CLEANING_PHOTO_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

// Échange de position de deux tâches voisines (flèches ↑ ↓ de la Direction).
// Renvoie les nouvelles positions [{ id, position }] à écrire, ou [] si le
// déplacement est impossible (déjà en haut / en bas).
export function moveTask(tasks, id, direction) {
  const sorted = [...tasks].sort((a, b) => a.position - b.position);
  const index = sorted.findIndex((t) => t.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= sorted.length) return [];
  const reordered = [...sorted];
  [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
  return reordered.map((t, i) => ({ id: t.id, position: i })).filter((t) => sorted.find((s) => s.id === t.id).position !== t.position);
}
