import test from "node:test";
import assert from "node:assert/strict";
import { ingredientEntries, planRename, planDelete } from "./ingredientsAdmin.js";

const items = [
  { id: "s1", name: "Sans Basilic", cat: "sans" },
  { id: "s2", name: "Sans Mozzarella", cat: "sans" },
  { id: "p1", name: "Margherita", cat: "pizza", ingredients: ["Mozzarella", "Basilic"] },
  { id: "p2", name: "Reine", cat: "pizza", ingredients: ["mozzarella", "Jambon"] },
  { id: "d1", name: "Tiramisu", cat: "dessert" },
];

test("entries: union sans + pizzas, dédoublonnée, triée", () => {
  const e = ingredientEntries(items);
  assert.deepEqual(e.map((x) => x.name), ["Basilic", "Jambon", "Mozzarella"]);
  assert.equal(e.find((x) => x.name === "Mozzarella").usedBy.length, 2);
  assert.deepEqual(e.find((x) => x.name === "Jambon").sansIds, []);
});

test("rename met à jour sans + pizzas", () => {
  const p = planRename(items, "Mozzarella", "Fior di latte");
  assert.deepEqual(p.sansUpdates, [{ id: "s2", name: "Sans Fior di latte" }]);
  assert.equal(p.itemUpdates.length, 2);
  assert.deepEqual(p.itemUpdates[1].ingredients, ["Fior di latte", "Jambon"]);
  assert.equal(p.oldKey, "ing:mozzarella");
  assert.equal(p.newKey, "ing:fior di latte");
});

test("rename: vide ou déjà existant refusé, changement de casse permis", () => {
  assert.equal(planRename(items, "Jambon", "  ").error, "empty");
  assert.equal(planRename(items, "Jambon", "basilic").error, "exists");
  assert.equal(planRename(items, "Jambon", "JAMBON").error, undefined);
});

test("delete retire des pizzas et supprime le sans", () => {
  const p = planDelete(items, "Basilic");
  assert.deepEqual(p.sansDeletes, ["s1"]);
  assert.deepEqual(p.itemUpdates, [{ id: "p1", ingredients: ["Mozzarella"] }]);
  assert.equal(p.key, "ing:basilic");
});
