// Tests du contrôle serveur des paniers. Lancer : node lib/orderGuard.test.mjs
import { noteTokens, checkOrderAvailability } from "./orderGuard.js";

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) passed++;
  else {
    failed++;
    console.error("  ✗ " + name);
  }
}

// Faux client Supabase : tables en mémoire, filtres .eq / .in appliqués.
function fakeClient(tables, { failTable } = {}) {
  return {
    rpc: async () => ({ data: "riec" }),
    from(table) {
      let rows = tables[table] || [];
      const q = {
        select: () => q,
        eq: (c, v) => ((rows = rows.filter((r) => r[c] === v)), q),
        in: (c, vs) => ((rows = rows.filter((r) => vs.includes(r[c]))), q),
        then: (resolve) => resolve(table === failTable ? { data: null, error: { message: "boom" } } : { data: rows, error: null }),
      };
      return q;
    },
  };
}

const PAN = "noel-panetonne";
const tables = {
  ruptures: [
    { restaurant_id: "riec", item_id: "opt:g1:Traditionnel (rouge)" },
    { restaurant_id: "riec", item_id: "noel-coffret" },
    { restaurant_id: "quimperle", item_id: "pizza-royale" },
  ],
  menu_item_option_groups: [{ menu_item_id: PAN, group_id: "g1", required: true }],
  menu_options: [
    { group_id: "g1", name: "Traditionnel (rouge)" },
    { group_id: "g1", name: "Chocolat (orange)" },
  ],
};
const line = (o) => ({ id: PAN, name: "Panettone", qty: 1, note: null, modifiers: [], ...o });

ok(noteTokens("Chocolat (orange)").join("|") === "Chocolat (orange)", "note simple");
ok(noteTokens("Parfum : Vanille, Chocolat · Cuisson : Bien cuite").join("|") === "Vanille|Chocolat|Bien cuite", "note multi-groupes");
ok(noteTokens(null).length === 0, "note vide");

const c = fakeClient(tables);
ok((await checkOrderAvailability(c, [line({ note: "Chocolat (orange)" })])) === null, "option dispo : accepté");
ok(/Choisis une option/.test((await checkOrderAvailability(c, [line()])) || ""), "option obligatoire manquante : refusé (cas du panettone sans option)");
ok(/n'est plus disponible/.test((await checkOrderAvailability(c, [line({ note: "Traditionnel (rouge)" })])) || ""), "option en rupture : refusé");
ok(/n'est plus disponible/.test((await checkOrderAvailability(c, [{ id: "noel-coffret", name: "Coffret", note: null }])) || ""), "produit entier en rupture : refusé");
ok((await checkOrderAvailability(c, [{ id: "pizza-royale", name: "Royale", note: null }])) === null, "rupture d'un autre restaurant ignorée");
ok((await checkOrderAvailability(c, [{ id: "noel-coffret", name: "Coffret" }], { checkRuptures: false })) === null, "précommande : rupture du jour ignorée");
ok((await checkOrderAvailability(c, [line({ note: "Traditionnel (rouge)" })], { checkRuptures: false })) === null, "précommande : option en rupture ignorée");
ok(/Choisis une option/.test((await checkOrderAvailability(c, [line()], { checkRuptures: false })) || ""), "précommande : option obligatoire quand même exigée");
ok((await checkOrderAvailability(fakeClient(tables, { failTable: "ruptures" }), [line()])) === null, "lecture en échec : on laisse passer");
ok((await checkOrderAvailability(c, [])) === null, "panier vide : rien à contrôler");

if (failed > 0) {
  console.error(`orderGuard: ${failed} échec(s), ${passed} ok`);
  process.exit(1);
}
console.log(`orderGuard: ${passed} tests ok`);
