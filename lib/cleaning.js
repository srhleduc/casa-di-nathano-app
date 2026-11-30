// Logique pure du module Ménage (testée dans lib/cleaning.test.mjs).

export const CLEANING_PHOTO_RETENTION_DAYS = 7;

const PARIS_DAY = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// Clé de jour « AAAA-MM-JJ » à l'heure de Paris. Sert à décider si une photo
// compte pour « aujourd'hui » : la remise à zéro de la checklist se fait donc
// d'elle-même à minuit, heure de l'établissement, quel que soit le fuseau de
// la tablette.
export function parisDayKey(date) {
  return PARIS_DAY.format(date instanceof Date ? date : new Date(date));
}

// Photos prises aujourd'hui pour une tâche, plus ancienne d'abord.
export function photosForTaskToday(photos, taskId, now = new Date()) {
  const today = parisDayKey(now);
  return photos
    .filter((p) => p.taskId === taskId && parisDayKey(p.takenAt) === today)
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
