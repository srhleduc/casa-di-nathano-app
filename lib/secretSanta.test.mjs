// Tests de la roue Secret Santa. Lancer : node lib/secretSanta.test.mjs
import assert from "node:assert/strict";
import { wheelTargetRotation } from "./secretSantaWheel.js";

// Pour chaque part et plusieurs rotations de départ, la part visée doit
// finir exactement sous le repère (centre de la part ≡ 0° une fois tournée),
// et la roue ne doit jamais reculer.
for (const count of [3, 9, 10]) {
  for (const current of [0, 17.5, 359, 1234.5]) {
    for (let i = 0; i < count; i++) {
      const target = wheelTargetRotation(i, count, current);
      const center = (i + 0.5) * (360 / count);
      const landed = (((target + center) % 360) + 360) % 360;
      assert.ok(Math.min(landed, 360 - landed) < 1e-9, `count=${count} i=${i} current=${current} landed=${landed}`);
      assert.ok(target >= current + 5 * 360, "la roue doit faire au moins 5 tours");
    }
  }
}
console.log("secretSanta wheel: OK");
