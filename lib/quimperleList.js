// Logique pure de la « Liste Quimperlé » (testée dans lib/quimperleList.test.mjs).
//
// La liste sert à noter chaque soir ce qui manque à Quimperlé pour le lendemain
// (tout est stocké et produit à Riec). Le catalogue de produits proposés n'est
// jamais saisi à la main : il est calculé à partir de ce qui est réellement au
// menu, donc ajouter / retirer une pizza, une boisson ou un dessert met la
// liste à jour tout seul.
//
// Sources du catalogue, dans l'ordre d'affichage :
//   1. ingrédients cochés sur les plats du menu (Logistique → Menu : pizzas,
//      panuzzo, antipasti, salades — champ `ingredients` du produit), rangés par
//      rayon (table order_list_rayons). Le module « coût de revient » (recettes
//      pizza_ingredients) n'est PAS utilisé ;
//   2. articles des autres catégories du menu (boissons, desserts, café…) ;
//   3. produits fixes (ménage…) gérés par la Direction ;
//   4. « Ajouts manuels » : saisie libre, pour un produit hors liste.

// Catégories dont les articles se composent d'ingrédients cochés : on liste
// leurs ingrédients, pas les plats eux-mêmes.
export const RECIPE_CATEGORIES = ["pizza", "panuzzo", "antipasti", "salade"];

// Catégories du menu qui ne sont pas des produits à commander (options /
// suppléments de personnalisation) + celles déjà couvertes par les ingrédients.
export const EXCLUDED_MENU_CATEGORIES = ["supplement", "sans", ...RECIPE_CATEGORIES];

// Rayons d'ingrédients, dans l'ordre d'affichage (même découpage que la liste
// WhatsApp d'origine).
export const INGREDIENT_LIST_CATEGORIES = ["Base", "Huiles", "Viandes", "Fromages", "Légumes & herbes", "Épicerie", "Emballages"];
export const OTHER_INGREDIENTS = "Autres ingrédients";
export const MANUAL_CATEGORY = "Ajouts manuels";

const EMOJIS = {
  Base: "🥛",
  Huiles: "🫒",
  Viandes: "🥩",
  Fromages: "🧀",
  "Légumes & herbes": "🥬",
  Épicerie: "🌰",
  Emballages: "📦",
  Ménage: "🧹",
  [OTHER_INGREDIENTS]: "🧂",
  [MANUAL_CATEGORY]: "✍️",
};

export const emojiForListCategory = (label) => EMOJIS[label] || "📋";

const byLabel = (a, b) => a.label.localeCompare(b.label, "fr");

// Clés des lignes / produits : stables, préfixées par leur origine.
// Nom d'ingrédient comparé sans casse, sans accents ni espaces superflus :
// « Fior di latte » et « fior di latte » sont le même ingrédient.
export const normalizeName = (name) =>
  String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
export const ingredientKey = (name) => `ing:${normalizeName(name)}`;
export const menuItemKey = (id) => `menu:${id}`;
export const productKey = (id) => `prod:${id}`;
export const isManualKey = (key) => String(key).startsWith("manual:");

// Catalogue : [{ id, label, emoji, products: [{ key, label, kind, ref }] }].
//  - menuItems        : useMenu().menuItems
//  - rayons           : rayon de chaque ingrédient [{ key, category }] (useListRayons)
//  - menuCategories   : useMenuCategories().categories (actives, dans l'ordre)
//  - products         : produits fixes [{ id, label, category, position }]
//  - hiddenKeys       : clés masquées par la Direction
// `includeHidden` (édition Direction) garde les produits masqués, marqués `hidden`.
export function buildListCatalog({ menuItems = [], rayons = [], menuCategories = [], products = [], hiddenKeys = [], includeHidden = false }) {
  const hidden = new Set(hiddenKeys);
  const sections = [];

  function keep(key) {
    return includeHidden || !hidden.has(key);
  }
  function tag(p) {
    return hidden.has(p.key) ? { ...p, hidden: true } : p;
  }

  // 1. Ingrédients cochés sur les plats actuellement au menu. Un plat retiré du
  // menu ne compte plus : un ingrédient qu'aucun plat n'utilise plus disparaît.
  const rayonByKey = new Map(rayons.map((r) => [r.key, (r.category || "").trim()]));
  const byRayon = new Map();
  const seen = new Set();
  for (const item of menuItems) {
    if (!RECIPE_CATEGORIES.includes(item.cat) || !Array.isArray(item.ingredients)) continue;
    for (const name of item.ingredients) {
      const label = String(name || "").trim();
      const key = ingredientKey(label);
      if (!label || seen.has(key)) continue;
      seen.add(key);
      if (!keep(key)) continue;
      const rayon = rayonByKey.get(key) || OTHER_INGREDIENTS;
      if (!byRayon.has(rayon)) byRayon.set(rayon, []);
      byRayon.get(rayon).push(tag({ key, label, kind: "ingredient", ref: key, rayon }));
    }
  }
  const orderedRayons = [
    ...INGREDIENT_LIST_CATEGORIES.filter((r) => byRayon.has(r)),
    ...[...byRayon.keys()].filter((r) => !INGREDIENT_LIST_CATEGORIES.includes(r) && r !== OTHER_INGREDIENTS).sort((a, b) => a.localeCompare(b, "fr")),
    ...(byRayon.has(OTHER_INGREDIENTS) ? [OTHER_INGREDIENTS] : []),
  ];
  for (const r of orderedRayons) {
    sections.push({ id: `ing:${r}`, label: r, emoji: emojiForListCategory(r), products: byRayon.get(r).sort(byLabel) });
  }

  // 2. Articles des autres catégories du menu (catégories actives, dans l'ordre
  // défini par la Direction ; une catégorie désactivée disparaît).
  for (const cat of menuCategories) {
    if (EXCLUDED_MENU_CATEGORIES.includes(cat.key)) continue;
    const items = menuItems
      .filter((m) => m.cat === cat.key)
      .map((m) => ({ key: menuItemKey(m.id), label: m.name, kind: "menu", ref: m.id }))
      .filter((p) => keep(p.key))
      .map(tag)
      .sort(byLabel);
    if (items.length) sections.push({ id: `menu:${cat.key}`, label: cat.label, emoji: cat.emoji || "🏷️", products: items });
  }

  // 3. Produits fixes (ménage…), regroupés par catégorie dans l'ordre de saisie.
  const fixed = new Map();
  for (const p of [...products].sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.label.localeCompare(b.label, "fr"))) {
    const cat = (p.category || "").trim() || "Divers";
    if (!fixed.has(cat)) fixed.set(cat, []);
    fixed.get(cat).push({ key: productKey(p.id), label: p.label, kind: "fixed", ref: p.id });
  }
  // Même nom qu'un rayon d'ingrédients (ex. « Huiles ») : on complète ce rayon
  // au lieu d'afficher deux rubriques.
  for (const [cat, list] of fixed) {
    const rayon = sections.find((s) => s.id === `ing:${cat}`);
    if (rayon) {
      rayon.products = [...rayon.products, ...list].sort(byLabel);
      continue;
    }
    sections.push({ id: `prod:${cat}`, label: cat, emoji: emojiForListCategory(cat), products: list });
  }

  return sections;
}

// Vue affichée : le catalogue + la quantité de chaque ligne sélectionnée.
// Une ligne dont le produit n'est plus au catalogue (pizza retirée entre-temps,
// produit masqué) reste visible tant qu'elle est sur la liste, dans sa catégorie
// d'origine — on ne perd jamais une demande déjà saisie. Les saisies libres
// forment la dernière section. `total` = nombre de produits demandés.
export function buildListView(sections, lines = []) {
  const byKey = new Map(lines.map((l) => [l.key, l]));
  const placed = new Set();
  const view = sections.map((s) => ({
    ...s,
    items: s.products.map((p) => {
      const line = byKey.get(p.key);
      if (line) placed.add(p.key);
      return { ...p, qty: line?.qty || 0, done: Boolean(line?.done) };
    }),
  }));

  for (const line of lines) {
    if (placed.has(line.key) || isManualKey(line.key)) continue;
    let section = view.find((s) => s.label === line.category);
    if (!section) {
      section = { id: `orphan:${line.category}`, label: line.category, emoji: emojiForListCategory(line.category), products: [], items: [] };
      view.push(section);
    }
    section.items.push({ key: line.key, label: line.label, kind: "orphan", ref: null, qty: line.qty, done: line.done });
    section.items.sort(byLabel);
  }

  const manual = lines.filter((l) => isManualKey(l.key)).map((l) => ({ key: l.key, label: l.label, kind: "manual", ref: null, qty: l.qty, done: l.done }));
  view.push({ id: "manual", label: MANUAL_CATEGORY, emoji: emojiForListCategory(MANUAL_CATEGORY), products: [], items: manual });

  return {
    sections: view.map((s) => ({ ...s, selectedCount: s.items.filter((i) => i.qty > 0).length })),
    total: lines.length,
    doneCount: lines.filter((l) => l.done).length,
  };
}

// Nouvelle quantité après un appui sur + / − (jamais négative ; 0 = retiré).
export function nextQty(current, delta) {
  return Math.max(0, (Number(current) || 0) + delta);
}

// Saisie libre : retire les espaces en trop ; renvoie null si vide.
export function cleanManualLabel(raw) {
  const label = String(raw || "").replace(/\s+/g, " ").trim();
  return label ? label.slice(0, 80) : null;
}

// Une saisie libre déjà présente (même libellé, sans tenir compte de la casse
// ni des accents) : on augmente sa quantité plutôt que de créer un doublon.
const norm = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function findManualDuplicate(lines, label) {
  const n = norm(label);
  return lines.find((l) => isManualKey(l.key) && norm(l.label) === n) || null;
}
