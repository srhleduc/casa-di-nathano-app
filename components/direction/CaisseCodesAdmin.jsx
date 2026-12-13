"use client";

import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { RESTAURANT_ID } from "@/lib/restaurant";
import { useRealtimeTable } from "@/lib/useRealtimeTable";
import { useMenu, useFormulas } from "@/lib/data";
import { eur } from "@/lib/menu";

// Codes caisse : le code-barres saisi dans la fiche produit SumUp (champ
// « Code-barres »). Trois jeux de codes, par restaurant :
//  - Produits : un code par produit (envoi normal) ;
//  - Formules : le code du produit « version formule » (le Coca à 0,00 € de la
//    catégorie Formule de SumUp n'est pas le Coca à 2,50 €) ;
//  - Suppléments : un code par MONTANT (tous les suppléments à 2 € = une case).
// Chiffres uniquement (1 à 20). Un même code peut servir à plusieurs lignes.
const RESTAURANTS = [
  { id: "quimperle", label: "Casa Di Luigi (Quimperlé)" },
  { id: "riec", label: "Casa Di Nathano (Riec)" },
];

const MODES = [
  { key: "produits", label: "Produits", table: "caisse_codes", keyColumn: "item_id" },
  { key: "formules", label: "Formules", table: "caisse_codes_formule", keyColumn: "item_id" },
  { key: "supplements", label: "Suppléments (par prix)", table: "caisse_codes_prix", keyColumn: "prix" },
];

const priceKey = (n) => (Math.round(Number(n) * 100) / 100).toFixed(2);

function mapCodeRow(row) {
  return { key: row.item_id ?? priceKey(row.prix), code: row.code };
}

export default function CaisseCodesAdmin() {
  const [restaurantId, setRestaurantId] = useState(RESTAURANT_ID || "quimperle");
  const [modeKey, setModeKey] = useState("produits");
  const mode = MODES.find((m) => m.key === modeKey);
  const { menuItems } = useMenu();
  const { formulas } = useFormulas();
  const { rows, reload } = useRealtimeTable({
    table: mode.table,
    mapRow: mapCodeRow,
    eq: { column: "restaurant_id", value: restaurantId },
  });
  const codes = useMemo(() => new Map(rows.map((r) => [r.key, r.code])), [rows]);
  const [drafts, setDrafts] = useState({});
  const [errors, setErrors] = useState({});
  const [filter, setFilter] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [newPrice, setNewPrice] = useState("");
  const [extraPrices, setExtraPrices] = useState([]);
  const [formulaId, setFormulaId] = useState(""); // onglet Formules : "" = toutes

  // Lignes affichées selon l'onglet : { key, label, sub }.
  const lines = useMemo(() => {
    if (modeKey === "produits") {
      return menuItems.map((m) => ({ key: m.id, label: m.name, sub: eur(m.price) }));
    }
    if (modeKey === "formules") {
      const byId = new Map(menuItems.map((m) => [m.id, m]));
      const seen = new Map();
      for (const f of formulas) {
        if (formulaId && f.id !== formulaId) continue;
        for (const slot of f.slots || []) {
          for (const entry of slot.items || []) {
            const item = byId.get(entry.itemId);
            if (!item) continue;
            const list = seen.get(item.id) || { item, formulas: new Set() };
            list.formulas.add(f.name);
            seen.set(item.id, list);
          }
        }
      }
      return [...seen.values()]
        .sort((a, b) => a.item.name.localeCompare(b.item.name, "fr"))
        .map(({ item, formulas: fs }) => ({ key: item.id, label: item.name, sub: [...fs].join(" · ") }));
    }
    // Suppléments : montants des suppléments du menu, des formules, et ceux déjà saisis.
    const amounts = new Set();
    for (const m of menuItems) if (m.cat === "supplement" && m.price > 0 && m.price < 100) amounts.add(priceKey(m.price));
    for (const f of formulas) for (const slot of f.slots || []) for (const e of slot.items || []) if (Number(e.supplement) > 0) amounts.add(priceKey(e.supplement));
    for (const r of rows) amounts.add(r.key);
    for (const k of extraPrices) amounts.add(k);
    return [...amounts]
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => ({ key: k, label: eur(Number(k)), sub: "Tous les suppléments à ce prix" }));
  }, [modeKey, menuItems, formulas, rows, extraPrices, formulaId]);

  const list = lines.filter((l) => {
    if (onlyMissing && codes.has(l.key)) return false;
    return !filter || l.label.toLowerCase().includes(filter.toLowerCase());
  });
  const missing = lines.filter((l) => !codes.has(l.key)).length;

  function rowValues(key, code) {
    return mode.keyColumn === "prix"
      ? { restaurant_id: restaurantId, prix: Number(key), code }
      : { restaurant_id: restaurantId, item_id: key, code };
  }

  async function save(line) {
    const raw = (drafts[line.key] ?? codes.get(line.key) ?? "").trim();
    setErrors((e) => ({ ...e, [line.key]: null }));
    if (raw === (codes.get(line.key) ?? "")) return;
    let res;
    if (raw === "") {
      res = await supabase.from(mode.table).delete().eq("restaurant_id", restaurantId).eq(mode.keyColumn, line.key);
    } else {
      if (!/^[0-9]{1,20}$/.test(raw)) {
        setErrors((e) => ({ ...e, [line.key]: "Chiffres uniquement (1 à 20)." }));
        return;
      }
      // Un même code peut servir à plusieurs produits (ex. tous les suppléments
      // à 2 € = une seule case dans SumUp) : on demande confirmation.
      const clash = rows.find((r) => r.code === raw && r.key !== line.key);
      if (clash) {
        const other = lines.find((l) => l.key === clash.key);
        if (!window.confirm(`Le code ${raw} est déjà utilisé par « ${other?.label || clash.key} ». L'utiliser aussi pour « ${line.label} » ?`)) {
          setDrafts((d) => { const n = { ...d }; delete n[line.key]; return n; });
          return;
        }
      }
      res = await supabase.from(mode.table).upsert(rowValues(line.key, raw));
    }
    if (res.error) setErrors((e) => ({ ...e, [line.key]: "Enregistrement impossible." }));
    else {
      setDrafts((d) => { const n = { ...d }; delete n[line.key]; return n; });
      await reload();
    }
  }

  // Attribue un code aux lignes sans code de l'onglet affiché. Les codes
  // existants ne changent jamais. Produits : premiers numéros libres (1, 2, 3…).
  // Formules et suppléments : à la suite du plus grand code déjà utilisé, pour ne
  // jamais retomber sur le code d'un autre produit. En formule, un produit et sa
  // variante « à emporter » (même nom) reçoivent le même code, puisque c'est le
  // même produit dans SumUp.
  const [generating, setGenerating] = useState(false);
  async function generateMissing() {
    const todo = lines.filter((l) => !codes.has(l.key));
    if (todo.length === 0) return;
    if (!window.confirm(`Attribuer un code à ${todo.length} ligne(s) sans code ? Les codes existants ne changent pas.`)) return;
    setGenerating(true);
    try {
      // Tous les codes déjà pris pour ce restaurant (3 tables), pour ne rien réutiliser.
      const all = await Promise.all(
        ["caisse_codes", "caisse_codes_formule", "caisse_codes_prix"].map((t) => supabase.from(t).select("code").eq("restaurant_id", restaurantId))
      );
      const used = new Set(all.flatMap((r) => (r.data || []).map((x) => x.code)));
      const numeric = [...used].map(Number).filter((n) => n < 100000000);
      let n = modeKey === "produits" ? 0 : Math.max(0, ...numeric);
      const next = () => {
        do n += 1; while (used.has(String(n)));
        used.add(String(n));
        return String(n);
      };
      const baseName = (label) => label.toLowerCase().replace(/\s*\(à emporter\)\s*$/, "").trim();
      const byName = new Map();
      const toInsert = todo.map((l) => {
        let code;
        if (modeKey === "formules") {
          const k = baseName(l.label);
          code = byName.get(k) || next();
          byName.set(k, code);
        } else {
          code = next();
        }
        return rowValues(l.key, code);
      });
      const { error } = await supabase.from(mode.table).insert(toInsert);
      if (error) window.alert(`Impossible de générer les codes (${error.message}).`);
    } finally {
      setGenerating(false);
      await reload();
    }
  }

  // Montant ajouté à la main : la ligne s'affiche pour y saisir le code.
  function addPrice() {
    const v = Number(String(newPrice).replace(",", "."));
    if (!(v > 0)) return;
    setNewPrice("");
    setExtraPrices((p) => (p.includes(priceKey(v)) ? p : [...p, priceKey(v)]));
  }

  return (
    <div className="p-6 max-w-3xl">
      <h2 className="display-font text-2xl font-bold mb-1">Codes caisse</h2>
      <p className="text-sm text-[#c9b8a4] mb-4">
        Le code-barres de chaque produit, identique à celui de la fiche SumUp. {missing} ligne(s) sans code.
      </p>
      <div className="flex gap-2 flex-wrap mb-3">
        {MODES.map((m) => (
          <button key={m.key} onClick={() => { setModeKey(m.key); setFilter(""); setOnlyMissing(false); }}
            className={`tap-scale rounded-full px-4 py-2 font-bold border-2 text-sm ${modeKey === m.key ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
            {m.label}
          </button>
        ))}
      </div>
      <div className="flex gap-2 flex-wrap mb-4">
        <select value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} className="rounded-xl px-3 py-2 bg-[#211712] border border-[#3a2b1f]">
          {RESTAURANTS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Chercher" className="rounded-xl px-3 py-2 bg-[#211712] border border-[#3a2b1f] flex-1 min-w-[10rem]" />
        <button onClick={generateMissing} disabled={generating || missing === 0} className="tap-scale rounded-xl px-4 py-2 font-bold border-2" style={{ borderColor: "#E8B23D", color: "#E8B23D" }}>
          {generating ? "…" : "Générer les codes manquants"}
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Sans code seulement
        </label>
      </div>
      {modeKey === "formules" && (
        <select value={formulaId} onChange={(e) => setFormulaId(e.target.value)} className="rounded-xl px-3 py-2 bg-[#211712] border border-[#3a2b1f] mb-4 w-full">
          <option value="">Toutes les formules</option>
          {formulas.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      )}
      {modeKey === "supplements" && (
        <div className="flex gap-2 mb-4">
          <input value={newPrice} onChange={(e) => setNewPrice(e.target.value)} inputMode="decimal" placeholder="Autre montant (ex. 1,50)" className="rounded-xl px-3 py-2 bg-[#211712] border border-[#3a2b1f] flex-1" />
          <button onClick={addPrice} className="tap-scale rounded-xl px-4 py-2 font-bold border-2 border-[#3a2b1f]">Ajouter</button>
        </div>
      )}
      <div className="flex flex-col gap-2">
        {list.map((l) => (
          <div key={l.key} className="rounded-xl border border-[#3a2b1f] bg-[#211712] px-3 py-2">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="font-bold truncate">{l.label}</div>
                <div className="text-xs text-[#c9b8a4]">{l.sub}</div>
              </div>
              <input
                inputMode="numeric"
                value={drafts[l.key] ?? codes.get(l.key) ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [l.key]: e.target.value }))}
                onBlur={() => save(l)}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                placeholder="code"
                className="w-40 rounded-lg px-3 py-2 bg-[#2c1c14] border border-[#3a2b1f] text-right"
              />
            </div>
            {errors[l.key] && <div className="text-xs font-bold mt-1" style={{ color: "#ff9b9b" }}>{errors[l.key]}</div>}
          </div>
        ))}
        {list.length === 0 && <div className="text-sm text-[#c9b8a4]">Rien à afficher.</div>}
      </div>
    </div>
  );
}
