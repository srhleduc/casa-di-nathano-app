"use client";

import { useState } from "react";
import { useListRayons, setListRayon, applyIngredientRename, applyIngredientDelete } from "@/lib/data";
import { ingredientEntries, planRename, planDelete } from "@/lib/ingredientsAdmin";
import { INGREDIENT_LIST_CATEGORIES, OTHER_INGREDIENTS } from "@/lib/quimperleList";

const inputStyle = { background: "#1a120d", border: "1px solid #3a2b1f", color: "#fff5ea" };

export default function IngredientsList({ menuItems }) {
  const { rayons } = useListRayons();
  const [renamingKey, setRenamingKey] = useState(null);
  const [draft, setDraft] = useState("");
  const [confirmDeleteKey, setConfirmDeleteKey] = useState(null);
  const [busyKey, setBusyKey] = useState(null);

  const entries = ingredientEntries(menuItems);
  const rayonOf = (key) => rayons.find((r) => r.key === key)?.category || "";

  async function run(key, fn, errMsg) {
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      console.error(err);
      alert(errMsg);
    } finally {
      setBusyKey(null);
    }
  }

  async function saveRename(entry) {
    const plan = planRename(menuItems, entry.name, draft);
    if (plan.error === "empty") return;
    if (plan.error === "exists") return alert("Un ingrédient porte déjà ce nom.");
    await run(entry.key, () => applyIngredientRename(plan, entry.key), "Échec du renommage.");
    setRenamingKey(null);
  }

  async function doDelete(entry) {
    const plan = planDelete(menuItems, entry.name);
    await run(entry.key, () => applyIngredientDelete(plan), "Échec de la suppression.");
    setConfirmDeleteKey(null);
  }

  return (
    <div className="mt-3 border-t border-[#3a2b1f] pt-3">
      <div className="text-xs text-[#a88f78] mb-2">
        {entries.length} ingrédients. Le rayon sert à ranger la Liste Quimperlé.
      </div>
      <div className="flex flex-col gap-2">
        {entries.map((e) => (
          <div key={e.key} className="rounded-xl border border-[#3a2b1f] p-3" style={{ opacity: busyKey === e.key ? 0.5 : 1 }}>
            {renamingKey === e.key ? (
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <input
                  autoFocus
                  value={draft}
                  onChange={(ev) => setDraft(ev.target.value)}
                  onKeyDown={(ev) => ev.key === "Enter" && saveRename(e)}
                  className="flex-1 min-w-[140px] rounded-lg px-3 py-2 text-sm"
                  style={inputStyle}
                />
                <button onClick={() => saveRename(e)} className="tap-scale rounded-full px-4 py-2 text-sm font-bold" style={{ background: "#C0392B", color: "#fff5ea" }}>
                  OK
                </button>
                <button onClick={() => setRenamingKey(null)} className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2 border-[#3a2b1f]">
                  Annuler
                </button>
              </div>
            ) : (
              <div className="font-bold mb-2">
                {e.name}
                <span className="text-xs font-normal text-[#8a7561]"> · {e.usedBy.length} produit{e.usedBy.length > 1 ? "s" : ""}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={rayonOf(e.key)}
                onChange={(ev) => run(e.key, () => setListRayon(e.key, ev.target.value), "Échec du changement de rayon.")}
                className="rounded-lg px-3 py-2 text-sm"
                style={inputStyle}
              >
                <option value="">{OTHER_INGREDIENTS}</option>
                {INGREDIENT_LIST_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  setRenamingKey(e.key);
                  setDraft(e.name);
                  setConfirmDeleteKey(null);
                }}
                className="tap-scale rounded-full px-3 py-2 text-sm font-bold border-2 border-[#3a2b1f]"
              >
                ✏️ Renommer
              </button>
              {confirmDeleteKey === e.key ? (
                <>
                  <button onClick={() => doDelete(e)} className="tap-scale rounded-full px-3 py-2 text-sm font-bold" style={{ background: "#C0392B", color: "#fff5ea" }}>
                    Confirmer{e.usedBy.length ? ` (retiré de ${e.usedBy.length} produit${e.usedBy.length > 1 ? "s" : ""})` : ""}
                  </button>
                  <button onClick={() => setConfirmDeleteKey(null)} className="tap-scale rounded-full px-3 py-2 text-sm font-bold border-2 border-[#3a2b1f]">
                    Annuler
                  </button>
                </>
              ) : (
                <button onClick={() => setConfirmDeleteKey(e.key)} className="tap-scale rounded-full px-3 py-2 text-sm font-bold border-2 border-[#3a2b1f]">
                  🗑 Supprimer
                </button>
              )}
            </div>
          </div>
        ))}
        {entries.length === 0 && <p className="text-[#8a7561]">Aucun ingrédient.</p>}
      </div>
    </div>
  );
}
