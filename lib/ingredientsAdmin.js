// Logique pure de la « Liste des ingrédients » (Menu admin).
// Un ingrédient = un produit « Sans X » (catégorie "sans") + son nom présent
// dans le tableau `ingredients` des pizzas / panuzzi cochés.
import { normalizeName, ingredientKey } from "./quimperleList.js";

export function sansName(name) {
  return `Sans ${name}`;
}

function sansIngredientName(item) {
  return String(item.name || "").replace(/^Sans\s+/i, "").trim();
}

// Liste triée : { name, key, sansIds, usedBy: [{id,name}] }
export function ingredientEntries(menuItems) {
  const map = new Map();
  const get = (name) => {
    const key = ingredientKey(name);
    if (!map.has(key)) map.set(key, { name, key, sansIds: [], usedBy: [] });
    return map.get(key);
  };
  for (const m of menuItems) {
    if (m.cat === "sans") {
      const n = sansIngredientName(m);
      if (n) get(n).sansIds.push(m.id);
    }
  }
  for (const m of menuItems) {
    if (m.cat === "sans" || !Array.isArray(m.ingredients)) continue;
    for (const n of m.ingredients) {
      if (!n) continue;
      get(n).usedBy.push({ id: m.id, name: m.name });
    }
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

function sameName(a, b) {
  return normalizeName(a) === normalizeName(b);
}

// Renommer : met à jour le produit « Sans X » et chaque pizza qui l'utilise.
export function planRename(menuItems, oldName, newName) {
  const name = String(newName || "").trim().replace(/\s+/g, " ");
  if (!name) return { error: "empty" };
  const oldKey = ingredientKey(oldName);
  const newKey = ingredientKey(name);
  if (oldKey !== newKey && ingredientEntries(menuItems).some((e) => e.key === newKey)) {
    return { error: "exists" };
  }
  const sansUpdates = [];
  const itemUpdates = [];
  for (const m of menuItems) {
    if (m.cat === "sans") {
      if (sameName(sansIngredientName(m), oldName)) sansUpdates.push({ id: m.id, name: sansName(name) });
    } else if (Array.isArray(m.ingredients) && m.ingredients.some((n) => sameName(n, oldName))) {
      itemUpdates.push({ id: m.id, ingredients: m.ingredients.map((n) => (sameName(n, oldName) ? name : n)) });
    }
  }
  return { name, oldKey, newKey, sansUpdates, itemUpdates };
}

// Supprimer : retire le nom des pizzas et supprime le produit « Sans X ».
export function planDelete(menuItems, name) {
  const sansDeletes = [];
  const itemUpdates = [];
  for (const m of menuItems) {
    if (m.cat === "sans") {
      if (sameName(sansIngredientName(m), name)) sansDeletes.push(m.id);
    } else if (Array.isArray(m.ingredients) && m.ingredients.some((n) => sameName(n, name))) {
      itemUpdates.push({ id: m.id, ingredients: m.ingredients.filter((n) => !sameName(n, name)) });
    }
  }
  return { key: ingredientKey(name), sansDeletes, itemUpdates };
}
