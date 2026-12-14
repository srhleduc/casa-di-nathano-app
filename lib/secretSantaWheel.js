// Angle final (en degrés, sens horaire) de la roue pour que la part `index`
// (sur `count` parts égales, la première démarrant en haut) s'arrête sous le
// repère en haut. `current` = rotation actuelle ; on fait toujours au moins
// `turns` tours complets de plus, sans jamais reculer.
export function wheelTargetRotation(index, count, current = 0, turns = 5) {
  const slice = 360 / count;
  const center = (index + 0.5) * slice;
  const wanted = (((360 - center) % 360) + 360) % 360;
  const base = ((current % 360) + 360) % 360;
  const delta = (((wanted - base) % 360) + 360) % 360;
  return current + turns * 360 + delta;
}
