// Logique pure des relevés de températures (Ménage / Hygiène), testée dans
// lib/temperatures.test.mjs. La journée de service (4h → 4h) vient de cleaning.js.

import { serviceDayKey } from "./cleaning.js";

export const TEMPERATURE_RETENTION_DAYS = 90;
export const DEFAULT_MAX_TEMP = 4;

// Lit une température saisie au clavier : accepte la virgule (« 3,5 »), un
// éventuel « °C » et un signe moins. Renvoie un nombre arrondi au dixième, ou
// null si la saisie n'est pas une température plausible (−50 à +50 °C).
export function parseTemperature(input) {
  if (typeof input === "number") return Number.isFinite(input) && input >= -50 && input <= 50 ? Math.round(input * 10) / 10 : null;
  const text = String(input ?? "")
    .replace(/°\s*c?/i, "")
    .replace(/\s+/g, "")
    .replace(",", ".")
    .replace(/^[−–]/, "-");
  if (!/^-?\d{1,2}(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < -50 || value > 50) return null;
  return Math.round(value * 10) / 10;
}

// « 3,5 °C » (virgule française).
export function formatTemperature(value) {
  return `${String(Math.round(Number(value) * 10) / 10).replace(".", ",")} °C`;
}

// Un relevé est hors limite quand il dépasse le seuil maximum (égal = accepté).
export function isOverLimit(value, maxTemp) {
  return Number(value) > Number(maxTemp);
}

// Relevés du jour de service en cours pour un point, plus ancien d'abord.
export function readingsForPointToday(readings, pointId, now = new Date()) {
  const today = serviceDayKey(now);
  return readings
    .filter((r) => r.pointId === pointId && serviceDayKey(r.takenAt) === today)
    .sort((a, b) => new Date(a.takenAt) - new Date(b.takenAt));
}

// Historique d'un point regroupé par journée de service, jour le plus récent
// d'abord ; dans un jour, relevé le plus récent d'abord.
export function readingsByDay(readings, pointId) {
  const byDay = new Map();
  for (const r of readings) {
    if (r.pointId !== pointId) continue;
    const day = serviceDayKey(r.takenAt);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(r);
  }
  return [...byDay.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([day, list]) => ({ day, readings: list.sort((a, b) => new Date(b.takenAt) - new Date(a.takenAt)) }));
}

// Un point est « fait aujourd'hui » dès qu'il a au moins un relevé du jour.
export function hasReadingToday(readings, pointId, now = new Date()) {
  return readingsForPointToday(readings, pointId, now).length > 0;
}

// Date limite de conservation : au-delà, le relevé (et sa photo) est purgé.
export function temperatureRetentionCutoff(now = new Date()) {
  return new Date(now.getTime() - TEMPERATURE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}
