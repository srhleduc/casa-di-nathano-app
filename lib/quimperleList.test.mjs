// Tests de la Liste Quimperlé. Lancer : node lib/quimperleList.test.mjs
import { buildListCatalog, buildListView, nextQty, cleanManualLabel, findManualDuplicate, normalizeName, ingredientKey, OTHER_INGREDIENTS, MANUAL_CATEGORY } from "./quimperleList.js";

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) passed++;
  else {
    failed++;
    console.error("  ✗ " + name);
  }
}

// Ingrédients = ceux cochés sur chaque plat dans Logistique → Menu (menu_items.ingredients).
const menuItems = [
  { id: "pizza-a", name: "Margherita", cat: "pizza", ingredients: ["Tomate", "Fior di latte", "Basilic"] },
  { id: "pizza-b", name: "Regina", cat: "pizza", ingredients: ["Tomate", "Jambon blanc", "fior di latte"] }, // casse différente : même ingrédient
  { id: "pizza-c", name: "Focaccia", cat: "pizza", ingredients: [] },
  { id: "pizza-d", name: "Sans coche", cat: "pizza" }, // champ absent
  { id: "panuzzo-1", name: "Panuzzo viande", cat: "panuzzo", ingredients: ["Roquette"] },
  { id: "vin-1", name: "Prosecco", cat: "vin", ingredients: ["Prosecco Bolla"] }, // hors plats : ignoré
  { id: "boisson-1", name: "Cola", cat: "boisson" },
  { id: "boisson-2", name: "Eau pétillante", cat: "boisson" },
  { id: "dessert-1", name: "Tiramisu Café", cat: "dessert" },
  { id: "supp-1", name: "Supplément jambon", cat: "supplement" },
  { id: "sans-1", name: "Sans oignon", cat: "sans" },
];
const rayons = [
  { key: "ing:tomate", category: "Base" },
  { key: "ing:fior di latte", category: "Fromages" },
  { key: "ing:jambon blanc", category: "Viandes" },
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
const base = { menuItems, rayons, menuCategories, products, hiddenKeys: [] };
const labels = (sections) => sections.map((s) => s.label);
const find = (sections, label) => sections.find((s) => s.label === label);
const names = (section) => section.products.map((p) => p.label).join();

// --- Clés ---
ok(normalizeName("  Crème   de Pistache ") === "creme de pistache", "nom normalisé (accents, casse, espaces)");
ok(ingredientKey("Éclats de pistaches") === "ing:eclats de pistaches", "clé d'ingrédient");

// --- Catalogue ---
let cat = buildListCatalog(base);
ok(JSON.stringify(labels(cat)) === JSON.stringify(["Base", "Viandes", "Fromages", OTHER_INGREDIENTS, "Boissons", "Vins", "Desserts", "Ménage"]), "ordre : rayons d'ingrédients, catégories du menu, produits fixes");
ok(names(find(cat, "Base")) === "Tomate", "ingrédient commun à 2 pizzas : une seule fois");
ok(names(find(cat, "Fromages")) === "Fior di latte", "même ingrédient écrit avec une autre casse : dédoublonné");
ok(names(find(cat, OTHER_INGREDIENTS)) === "Basilic,Roquette", "ingrédient sans rayon → « Autres ingrédients » (panuzzo inclus)");
ok(!JSON.stringify(cat).includes("Prosecco Bolla"), "ingrédients d'un vin ignorés (le vin est déjà dans « Vins »)");
ok(!find(cat, "Pizzas") && !find(cat, "Suppléments"), "pizzas et suppléments non listés comme produits");
ok(names(find(cat, "Boissons")) === "Cola,Eau pétillante", "articles d'une catégorie triés par nom");
ok(names(find(cat, "Ménage")) === "Lavettes,Serpillères", "produits fixes dans l'ordre de position");
ok(find(cat, "Desserts").products[0].key === "menu:dessert-1", "clé d'un article du menu");
ok(find(cat, "Base").products[0].key === "ing:tomate", "clé d'un ingrédient = nom normalisé");

// --- Mise à jour automatique : retirer / ajouter / modifier un plat ---
const withoutRegina = buildListCatalog({ ...base, menuItems: menuItems.filter((m) => m.id !== "pizza-b") });
ok(!find(withoutRegina, "Viandes"), "pizza retirée → ses ingrédients exclusifs disparaissent");
ok(names(find(withoutRegina, "Base")) === "Tomate", "pizza retirée → l'ingrédient partagé reste");
const withTruffe = buildListCatalog({
  ...base,
  menuItems: [...menuItems, { id: "pizza-e", name: "Truffe", cat: "pizza", ingredients: ["Huile d'olive à la truffe", "Jambon blanc à la truffe"] }],
});
ok(names(find(withTruffe, OTHER_INGREDIENTS)) === "Basilic,Huile d'olive à la truffe,Jambon blanc à la truffe,Roquette", "pizza ajoutée → ses nouveaux ingrédients apparaissent");
const uncheck = buildListCatalog({ ...base, menuItems: menuItems.map((m) => (m.id === "pizza-a" ? { ...m, ingredients: ["Tomate"] } : m)) });
ok(!JSON.stringify(uncheck).includes("Basilic"), "ingrédient décoché sur la fiche produit → disparaît de la liste");
const noDessert = buildListCatalog({ ...base, menuItems: menuItems.filter((m) => m.cat !== "dessert") });
ok(!find(noDessert, "Desserts"), "catégorie vide → section masquée");
const noDrinksCat = buildListCatalog({ ...base, menuCategories: menuCategories.filter((c) => c.key !== "boisson") });
ok(!find(noDrinksCat, "Boissons"), "catégorie de menu désactivée → section masquée");
ok(buildListCatalog({ menuItems: [], rayons: [], menuCategories: [], products: [] }).length === 0, "rien au menu → catalogue vide");

// --- Masquage Direction ---
const hid = buildListCatalog({ ...base, hiddenKeys: ["ing:roquette", "menu:boisson-1"] });
ok(names(find(hid, OTHER_INGREDIENTS)) === "Basilic", "ingrédient masqué retiré, les autres restent");
ok(!find(buildListCatalog({ ...base, hiddenKeys: ["ing:roquette", "ing:basilic"] }), OTHER_INGREDIENTS), "section entièrement masquée : disparaît");
ok(names(find(hid, "Boissons")) === "Eau pétillante", "article masqué retiré");
const hidEdit = buildListCatalog({ ...base, hiddenKeys: ["menu:boisson-1"], includeHidden: true });
ok(find(hidEdit, "Boissons").products.find((p) => p.key === "menu:boisson-1").hidden === true, "mode édition : masqué visible et marqué");

// --- Rayon personnalisé ---
const custom = buildListCatalog({ ...base, rayons: [...rayons, { key: "ing:basilic", category: "Surgelés" }] });
ok(labels(custom).indexOf("Surgelés") > labels(custom).indexOf("Fromages") && labels(custom).indexOf("Surgelés") < labels(custom).indexOf(OTHER_INGREDIENTS), "rayon inconnu placé après les rayons d'origine");

// --- Vue : quantités, orphelins, saisies libres ---
const lines = [
  { key: "ing:tomate", label: "Tomate", category: "Base", qty: 2, done: false, manual: false },
  { key: "menu:boisson-2", label: "Eau pétillante", category: "Boissons", qty: 1, done: true, manual: false },
  { key: "ing:gone", label: "Ancien ingrédient", category: "Base", qty: 3, done: false, manual: false },
  { key: "manual:1", label: "Papier toilette", category: MANUAL_CATEGORY, qty: 4, done: false, manual: true },
];
const view = buildListView(cat, lines);
ok(view.total === 4 && view.doneCount === 1, "total et lignes cochées");
ok(find(view.sections, "Base").items.find((i) => i.key === "ing:tomate").qty === 2, "quantité reportée sur le produit");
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
ok(findManualDuplicate([{ key: "ing:tomate", label: "Tomate" }], "Tomate") === null, "un produit du catalogue n'est pas un doublon de saisie libre");

console.log(`quimperleList: ${passed} OK, ${failed} échec(s)`);
if (failed) process.exit(1);

// Un produit fixe rangé dans un rayon existant le complète, sans doublon.
{
  const sections = buildListCatalog({
    menuItems: [{ id: "p", cat: "pizza", name: "P", ingredients: ["Huile d'olive"] }],
    rayons: [{ key: "ing:huile d'olive", category: "Huiles" }],
    products: [{ id: "b", label: "Balsamique", category: "Huiles", position: 5 }],
  }).filter((s) => s.label === "Huiles");
  if (sections.length !== 1 || sections[0].products.map((p) => p.label).join() !== "Balsamique,Huile d'olive") {
    throw new Error("Rayon Huiles non fusionné");
  }
}
