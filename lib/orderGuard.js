// Contrôle serveur d'un panier de click & collect avant de créer la commande ou
// d'encaisser : un produit (ou une option) passé en rupture dans Direction →
// Ruptures ne doit plus pouvoir être commandé, et un produit à option
// OBLIGATOIRE ne doit jamais partir sans option. Le navigateur filtre déjà tout
// ça, mais certains parcours (ex. la pop-up de campagne) l'ont contourné, et un
// panier ouvert avant la rupture reste valide côté navigateur.
//
// Sans effet de bord : on lit avec le jeton du compte restaurant (RLS), comme le
// reste des routes. Si une lecture échoue, on laisse passer (jamais bloquer une
// vraie commande à cause d'un incident de lecture).

import { optionRuptureKey } from "./menu.js";

// Choix d'options d'une ligne, sous forme de liste de noms. La note vaut
// « Chocolat (orange) », « Parfum : Vanille, Chocolat · Cuisson : Bien cuite »
// ou, pour une formule, « … · Vanille, Chocolat ».
export function noteTokens(note) {
  return String(note || "")
    .split(" · ")
    .flatMap((part) => {
      const i = part.indexOf(" : ");
      return (i >= 0 ? part.slice(i + 3) : part).split(",");
    })
    .map((s) => s.trim())
    .filter(Boolean);
}

// Renvoie un message à afficher au client si le panier n'est plus commandable,
// sinon null. `checkRuptures: false` pour une précommande (retrait un autre
// jour : une rupture d'aujourd'hui ne dit rien de ce jour-là).
export async function checkOrderAvailability(client, items, { restaurantId, checkRuptures = true } = {}) {
  try {
    const lines = (items || []).filter((i) => i && i.id);
    const ids = [...new Set(lines.map((i) => i.id))];
    if (!ids.length) return null;

    let rid = restaurantId;
    if (!rid) {
      const { data } = await client.rpc("my_restaurant_id");
      rid = data || null;
    }

    let ruptureQuery = client.from("ruptures").select("item_id");
    if (rid) ruptureQuery = ruptureQuery.eq("restaurant_id", rid);
    const [rup, lnk] = await Promise.all([
      ruptureQuery,
      client.from("menu_item_option_groups").select("menu_item_id, group_id, required").in("menu_item_id", ids),
    ]);
    if (rup.error || lnk.error) return null;

    const ruptures = new Set((rup.data || []).map((r) => r.item_id));
    const links = lnk.data || [];

    const groupIds = [...new Set(links.map((l) => l.group_id))];
    let options = [];
    if (groupIds.length) {
      const opt = await client.from("menu_options").select("group_id, name").in("group_id", groupIds);
      if (opt.error) return null;
      options = opt.data || [];
    }
    const optionsByGroup = new Map();
    for (const o of options) {
      if (!optionsByGroup.has(o.group_id)) optionsByGroup.set(o.group_id, []);
      optionsByGroup.get(o.group_id).push(o.name);
    }

    for (const line of lines) {
      const name = line.name || "Ce produit";
      if (checkRuptures && ruptures.has(line.id)) {
        return `« ${name} » n'est plus disponible. Retire-le de ton panier pour continuer.`;
      }

      const tokens = noteTokens(line.note);
      for (const link of links.filter((l) => l.menu_item_id === line.id)) {
        const names = optionsByGroup.get(link.group_id) || [];
        if (link.required && names.length > 0 && !tokens.some((t) => names.includes(t))) {
          return `Choisis une option pour « ${name} » (retire-le puis rajoute-le au panier).`;
        }
        if (checkRuptures) {
          const gone = tokens.find((t) => names.includes(t) && ruptures.has(optionRuptureKey(link.group_id, t)));
          if (gone) return `L'option « ${gone} » de « ${name} » n'est plus disponible. Retire le produit puis choisis une autre option.`;
        }
      }
    }
    return null;
  } catch (err) {
    console.error("[orderGuard]", err?.message || err);
    return null;
  }
}
