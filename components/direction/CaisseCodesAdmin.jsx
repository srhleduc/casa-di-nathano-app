"use client";

import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { RESTAURANT_ID } from "@/lib/restaurant";
import { useRealtimeTable } from "@/lib/useRealtimeTable";
import { useMenu } from "@/lib/data";
import { eur } from "@/lib/menu";

// Codes caisse : le code-barres saisi dans la fiche produit SumUp (champ
// « Code-barres »), un par produit et par restaurant. Utilisé par le boîtier
// qui envoie les commandes à la caisse. Chiffres uniquement (1 à 20).
const RESTAURANTS = [
  { id: "quimperle", label: "Casa Di Luigi (Quimperlé)" },
  { id: "riec", label: "Casa Di Nathano (Riec)" },
];

function mapCodeRow(row) {
  return { itemId: row.item_id, code: row.code };
}

export default function CaisseCodesAdmin() {
  const [restaurantId, setRestaurantId] = useState(RESTAURANT_ID || "quimperle");
  const { menuItems } = useMenu();
  const { rows, reload } = useRealtimeTable({
    table: "caisse_codes",
    mapRow: mapCodeRow,
    eq: { column: "restaurant_id", value: restaurantId },
  });
  const codes = useMemo(() => new Map(rows.map((r) => [r.itemId, r.code])), [rows]);
  const [drafts, setDrafts] = useState({}); // { [itemId]: string }
  const [errors, setErrors] = useState({});
  const [filter, setFilter] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);

  const list = menuItems.filter((m) => {
    if (onlyMissing && codes.has(m.id)) return false;
    return !filter || m.name.toLowerCase().includes(filter.toLowerCase());
  });
  const missing = menuItems.filter((m) => !codes.has(m.id)).length;

  async function save(item) {
    const raw = (drafts[item.id] ?? codes.get(item.id) ?? "").trim();
    setErrors((e) => ({ ...e, [item.id]: null }));
    if (raw === (codes.get(item.id) ?? "")) return;
    let res;
    if (raw === "") {
      res = await supabase.from("caisse_codes").delete().eq("restaurant_id", restaurantId).eq("item_id", item.id);
    } else {
      if (!/^[0-9]{1,20}$/.test(raw)) {
        setErrors((e) => ({ ...e, [item.id]: "Chiffres uniquement (1 à 20)." }));
        return;
      }
      // Un même code peut servir à plusieurs produits (ex. tous les suppléments
      // à 2 € = une seule case dans SumUp) : on demande confirmation.
      const clash = rows.find((r) => r.code === raw && r.itemId !== item.id);
      if (clash) {
        const other = menuItems.find((m) => m.id === clash.itemId);
        if (!window.confirm(`Le code ${raw} est déjà utilisé par « ${other?.name || clash.itemId} ». L'utiliser aussi pour « ${item.name} » ?`)) {
          setDrafts((d) => { const n = { ...d }; delete n[item.id]; return n; });
          return;
        }
      }
      res = await supabase.from("caisse_codes").upsert({ restaurant_id: restaurantId, item_id: item.id, code: raw });
    }
    if (res.error) setErrors((e) => ({ ...e, [item.id]: "Enregistrement impossible." }));
    else {
      setDrafts((d) => { const n = { ...d }; delete n[item.id]; return n; });
      await reload();
    }
  }

  // Attribue un code (1, 2…) à chaque produit sans code, en évitant les
  // codes déjà pris. Les codes existants ne sont jamais modifiés.
  const [generating, setGenerating] = useState(false);
  async function generateMissing() {
    const todo = menuItems.filter((m) => !codes.has(m.id));
    if (todo.length === 0) return;
    if (!window.confirm(`Attribuer un code à ${todo.length} produit(s) sans code ? Les codes existants ne changent pas.`)) return;
    setGenerating(true);
    const used = new Set(rows.map((r) => r.code));
    let n = 0; // codes courts : 1, 2, 3… (premiers numéros libres)
    const toInsert = todo.map((m) => {
      do n += 1; while (used.has(String(n)));
      used.add(String(n));
      return { restaurant_id: restaurantId, item_id: m.id, code: String(n) };
    });
    const { error } = await supabase.from("caisse_codes").insert(toInsert);
    setGenerating(false);
    await reload();
    if (error) window.alert(`Impossible de générer les codes (${error.message}).`);
  }

  return (
    <div className="p-6 max-w-3xl">
      <h2 className="display-font text-2xl font-bold mb-1">Codes caisse</h2>
      <p className="text-sm text-[#c9b8a4] mb-4">
        Le code-barres de chaque produit, identique à celui de la fiche SumUp. {missing} produit(s) sans code.
      </p>
      <div className="flex gap-2 flex-wrap mb-4">
        <select value={restaurantId} onChange={(e) => setRestaurantId(e.target.value)} className="rounded-xl px-3 py-2 bg-[#211712] border border-[#3a2b1f]">
          {RESTAURANTS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Chercher un produit" className="rounded-xl px-3 py-2 bg-[#211712] border border-[#3a2b1f] flex-1 min-w-[10rem]" />
        <button onClick={generateMissing} disabled={generating || missing === 0} className="tap-scale rounded-xl px-4 py-2 font-bold border-2" style={{ borderColor: "#E8B23D", color: "#E8B23D" }}>
          {generating ? "…" : "Générer les codes manquants"}
        </button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Sans code seulement
        </label>
      </div>
      <div className="flex flex-col gap-2">
        {list.map((m) => (
          <div key={m.id} className="rounded-xl border border-[#3a2b1f] bg-[#211712] px-3 py-2">
            <div className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="font-bold truncate">{m.name}</div>
                <div className="text-xs text-[#c9b8a4]">{eur(m.price)}</div>
              </div>
              <input
                inputMode="numeric"
                value={drafts[m.id] ?? codes.get(m.id) ?? ""}
                onChange={(e) => setDrafts((d) => ({ ...d, [m.id]: e.target.value }))}
                onBlur={() => save(m)}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                placeholder="code"
                className="w-40 rounded-lg px-3 py-2 bg-[#2c1c14] border border-[#3a2b1f] text-right"
              />
            </div>
            {errors[m.id] && <div className="text-xs font-bold mt-1" style={{ color: "#ff9b9b" }}>{errors[m.id]}</div>}
          </div>
        ))}
        {list.length === 0 && <div className="text-sm text-[#c9b8a4]">Aucun produit.</div>}
      </div>
    </div>
  );
}
