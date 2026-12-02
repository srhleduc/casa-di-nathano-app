// Tests de la Liste Quimperlé. Lancer : node lib/quimperleList.test.mjs
import { buildListCatalog, buildListView, nextQty, cleanManualLabel, findManualDuplicate, OTHER_INGREDIENTS, MANUAL_CATEGORY } from "./quimperleList.js";

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) passed++;
  else {
    failed++;
    console.error("  ✗ " + name);
  }
}

const menuItems = [
  { id: "pizza-a", name: "Margherita", cat: "pizza" },
  { id: "pizza-b", name: "Regina", cat: "pizza" },
  { id: "vin-1", name: "Prosecco", cat: "vin" },
  { id: "boisson-1", name: "Cola", cat: "boisson" },
  { id: "boisson-2", name: "Eau pétillante", cat: "boisson" },
  { id: "dessert-1", name: "Tiramisu Café", cat: "dessert" },
  { id: "supp-1", name: "Supplément jambon", cat: "supplement" },
  { id: "sans-1", name: "Sans oignon", cat: "sans" },
];
const ingredients = [
  { id: "i1", name: "Tomate", listCategory: "Base" },
  { id: "i2", name: "Fior di latte", listCategory: "Fromages" },
  { id: "i3", name: "Jambon blanc", listCategory: "Viandes" },
  { id: "i4", name: "Basilic", listCategory: null },
  { id: "i5", name: "Farine", listCategory: null },
  { id: "i6", name: "Prosecco Bolla", listCategory: null }, // ingrédient d'un vin : ne doit pas apparaître
  { id: "i7", name: "Ingrédient orphelin", listCategory: "Base" }, // aucune recette
];
const pizzaIngredients = [
  { menuItemId: "pizza-a", ingredientId: "i1" },
  { menuItemId: "pizza-a", ingredientId: "i2" },
  { menuItemId: "pizza-a", ingredientId: "i4" },
  { menuItemId: "pizza-a", ingredientId: "i5" },
  { menuItemId: "pizza-b", ingredientId: "i1" },
  { menuItemId: "pizza-b", ingredientId: "i3" },
  { menuItemId: "vin-1", ingredientId: "i6" },
];
const menuCategories = [
  { key: "pizza", label: "Pizzas", emoji: "🍕" },
  { key: "boisson", label: "Boissons", emoji: "🥤" },
  { key: "vin", label: "Vins", emoji: "🍷" },
  { key: "dessert", label: "Desserts", emoji: "🍰" },
  { key: "supplement", label: "Suppléments", emoji: "➕" },
];
const products = [
  { id: "p2", label: "Serpillères", category: "Ménage", position: 1 },
  { id: "p1", label: "Lavettes", category: "Ménage", position: 0 },
];
const base = { menuItems, pizzaIngredients, ingredients, menuCategories, products, hiddenKeys: [] };
const labels = (sections) => sections.map((s) => s.label);
const find = (sections, label) => sections.find((s) => s.label === label);

// --- Catalogue ---
let cat = buildListCatalog(base);
ok(JSON.stringify(labels(cat)) === JSON.stringify(["Base", "Viandes", "Fromages", OTHER_INGREDIENTS, "Boissons", "Vins", "Desserts", "Ménage"]), "ordre : rayons d'ingrédients, catégories du menu, produits fixes");
ok(find(cat, "Base").products.length === 1, "un ingrédient partagé par 2 pizzas n'apparaît qu'une fois");
ok(!JSON.stringify(cat).includes("Ingrédient orphelin"), "ingrédient sans recette absent");
ok(!JSON.stringify(cat).includes("Prosecco Bolla"), "ingrédient d'un vin absent (le vin est déjà dans « Vins »)");
ok(find(cat, OTHER_INGREDIENTS).products.map((p) => p.label).join() === "Basilic,Farine", "ingrédient sans rayon → « Autres ingrédients »");
ok(!find(cat, "Pizzas") && !find(cat, "Suppléments"), "pizzas (via ingrédients) et suppléments non listés comme produits");
ok(find(cat, "Boissons").products.map((p) => p.label).join() === "Cola,Eau pétillante", "articles d'une catégorie triés par nom");
ok(find(cat, "Ménage").products.map((p) => p.label).join() === "Lavettes,Serpillères", "produits fixes dans l'ordre de position");
ok(find(cat, "Desserts").products[0].key === "menu:dessert-1", "clé d'un article du menu");

// --- Mise à jour automatique : retirer / ajouter une pizza ---
const withoutRegina = buildListCatalog({ ...base, menuItems: menuItems.filter((m) => m.id !== "pizza-b") });
ok(!find(withoutRegina, "Viandes"), "pizza retirée → ses ingrédients exclusifs disparaissent");
ok(find(withoutRegina, "Base").products.length === 1, "pizza retirée → l'ingrédient partagé reste");
const newPizza = [...menuItems, { id: "pizza-c", name: "Truffe", cat: "pizza" }];
const newRecipe = [...pizzaIngredients, { menuItemId: "pizza-c", ingredientId: "i7" }];
const withNew = buildListCatalog({ ...base, menuItems: newPizza, pizzaIngredients: newRecipe });
ok(find(withNew, "Base").products.length === 2, "pizza ajoutée → ses nouveaux ingrédients apparaissent");
const noDessert = buildListCatalog({ ...base, menuItems: menuItems.filter((m) => m.cat !== "dessert") });
ok(!find(noDessert, "Desserts"), "catégorie vide → section masquée");
const noDrinksCat = buildListCatalog({ ...base, menuCategories: menuCategories.filter((c) => c.key !== "boisson") });
ok(!find(noDrinksCat, "Boissons"), "catégorie de menu désactivée → section masquée");

// --- Masquage Direction ---
const hid = buildListCatalog({ ...base, hiddenKeys: ["ing:i5", "menu:boisson-1"] });
ok(find(hid, OTHER_INGREDIENTS).products.map((p) => p.label).join() === "Basilic", "ingrédient masqué retiré, les autres restent");
ok(!find(buildListCatalog({ ...base, hiddenKeys: ["ing:i5", "ing:i4"] }), OTHER_INGREDIENTS), "section entièrement masquée : disparaît");
ok(find(hid, "Boissons").products.length === 1, "article masqué retiré");
const hidEdit = buildListCatalog({ ...base, hiddenKeys: ["menu:boisson-1"], includeHidden: true });
ok(find(hidEdit, "Boissons").products.find((p) => p.key === "menu:boisson-1").hidden === true, "mode édition : masqué visible et marqué");

// --- Rayon personnalisé ---
const custom = buildListCatalog({ ...base, ingredients: ingredients.map((i) => (i.id === "i4" ? { ...i, listCategory: "Surgelés" } : i)) });
ok(labels(custom).indexOf("Surgelés") > labels(custom).indexOf("Viandes") && labels(custom).indexOf("Surgelés") < labels(custom).indexOf(OTHER_INGREDIENTS), "rayon inconnu placé après les rayons d'origine");

// --- Vue : quantités, orphelins, saisies libres ---
const lines = [
  { key: "ing:i1", label: "Tomate", category: "Base", qty: 2, done: false, manual: false },
  { key: "menu:boisson-2", label: "Eau pétillante", category: "Boissons", qty: 1, done: true, manual: false },
  { key: "ing:gone", label: "Ancien ingrédient", category: "Base", qty: 3, done: false, manual: false },
  { key: "manual:1", label: "Papier toilette", category: MANUAL_CATEGORY, qty: 4, done: false, manual: true },
];
const view = buildListView(cat, lines);
ok(view.total === 4 && view.doneCount === 1, "total et lignes cochées");
ok(find(view.sections, "Base").items.find((i) => i.key === "ing:i1").qty === 2, "quantité reportée sur le produit");
ok(find(view.sections, "Base").items.some((i) => i.label === "Ancien ingrédient" && i.qty === 3), "ligne dont le produit a disparu : conservée dans sa catégorie");
ok(find(view.sections, "Base").selectedCount === 2, "compteur de produits demandés par section");
ok(find(view.sections, "Fromages").items[0].qty === 0, "produit non demandé : quantité 0");
const last = view.sections[view.sections.length - 1];
ok(last.label === MANUAL_CATEGORY && last.items.length === 1 && last.items[0].qty === 4, "saisies libres : dernière section");
ok(buildListView(cat, []).sections.at(-1).items.length === 0, "liste vide : section des ajouts manuels vide");
const orphanNewCat = buildListView(cat, [{ key: "menu:old", label: "Vieux produit", category: "Catégorie supprimée", qty: 1, done: false }]);
ok(find(orphanNewCat.sections, "Catégorie supprimée")?.items.length === 1, "ligne orpheline d'une catégorie disparue : section créée");

// --- Quantités ---
ok(nextQty(0, 1) === 1 && nextQty(1, 1) === 2, "+ incrémente");
ok(nextQty(1, -1) === 0 && nextQty(0, -1) === 0, "− s'arrête à 0 (= retiré)");
ok(nextQty(undefined, 1) === 1, "quantité absente = 0");

// --- Saisie libre ---
ok(cleanManualLabel("  Papier   toilette ") === "Papier toilette", "espaces normalisés");
ok(cleanManualLabel("   ") === null, "saisie vide refusée");
ok(findManualDuplicate(lines, "papier TOILETTE")?.key === "manual:1", "doublon détecté sans tenir compte de la casse");
ok(findManualDuplicate(lines, "Savon") === null, "pas de doublon");
ok(findManualDuplicate([{ key: "ing:i1", label: "Tomate" }], "Tomate") === null, "un produit du catalogue n'est pas un doublon de saisie libre");

console.log(`quimperleList: ${passed} OK, ${failed} échec(s)`);
if (failed) process.exit(1);
