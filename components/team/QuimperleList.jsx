"use client";

import { useMemo, useState } from "react";
import {
  useMenu,
  useMenuCategories,
  useListLines,
  useListProducts,
  useListHidden,
  useListRayons,
  setListLineQty,
  setListLineDone,
  clearListLines,
  addListProduct,
  deleteListProduct,
  setListKeyHidden,
  setListRayon,
} from "@/lib/data";
import {
  buildListCatalog,
  buildListView,
  nextQty,
  cleanManualLabel,
  findManualDuplicate,
  INGREDIENT_LIST_CATEGORIES,
  OTHER_INGREDIENTS,
  MANUAL_CATEGORY,
} from "@/lib/quimperleList";

const inputStyle = { background: "#140d08", border: "1px solid #3a2b1f", color: "#f5ebdd" };
const RED = "#C0392B";

function RoundButton({ onClick, children, label, disabled, tone = "neutral" }) {
  const filled = tone === "red";
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="tap-scale w-11 h-11 rounded-full flex items-center justify-center text-2xl font-bold shrink-0 disabled:opacity-30"
      style={filled ? { background: RED, color: "#fff5ea" } : { border: "2px solid #4a3826", color: "#f5ebdd" }}
    >
      {children}
    </button>
  );
}

// Une ligne produit : non demandée → un appui la met à 1 ; demandée → − quantité +
// et une pastille ✓ pour marquer « préparé » (côté Riec).
function ProductRow({ item, section, editMode, onSetQty, onToggleDone, onToggleHidden, onRayon, onDeleteFixed }) {
  const selected = item.qty > 0;
  const line = { key: item.key, label: item.label, category: section.label, manual: item.kind === "manual" };

  return (
    <div
      className="rounded-2xl px-4 py-3 flex items-center gap-3"
      style={{ background: selected ? "#2c1c14" : "#1a120b", border: `2px solid ${selected ? RED : "#2e2117"}`, opacity: item.hidden ? 0.5 : 1 }}
    >
      {selected ? (
        <button
          onClick={() => onToggleDone(item)}
          aria-label={item.done ? "Marquer comme non préparé" : "Marquer comme préparé"}
          className="tap-scale w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0"
          style={item.done ? { background: "#2f7d4f", color: "#fff", border: "2px solid #2f7d4f" } : { border: "2px solid #4a3826", color: "transparent" }}
        >
          ✓
        </button>
      ) : null}

      <button
        onClick={() => onSetQty(line, 1)}
        disabled={selected || editMode}
        className="flex-1 min-w-0 text-left font-semibold text-lg leading-tight py-1"
        style={{ textDecoration: item.done ? "line-through" : "none", color: item.done ? "#8a7a69" : "#f5ebdd" }}
      >
        {item.label}
        {item.hidden && <span className="ml-2 text-xs font-normal text-[#a88f78]">(masqué)</span>}
        {item.kind === "orphan" && <span className="ml-2 text-xs font-normal text-[#a88f78]">(n'est plus au menu)</span>}
      </button>

      {editMode && !selected && (
        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          {item.kind === "ingredient" && (
            <select
              value={item.rayon === OTHER_INGREDIENTS ? "" : item.rayon}
              onChange={(e) => onRayon(item, e.target.value)}
              className="rounded-lg px-2 py-1 text-sm outline-none"
              style={inputStyle}
              aria-label="Rayon"
            >
              <option value="">{OTHER_INGREDIENTS}</option>
              {INGREDIENT_LIST_CATEGORIES.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          )}
          {(item.kind === "ingredient" || item.kind === "menu") && (
            <button onClick={() => onToggleHidden(item)} className="tap-scale text-sm text-[#c9b8a4] underline">
              {item.hidden ? "Réafficher" : "Masquer"}
            </button>
          )}
          {item.kind === "fixed" && (
            <button onClick={() => onDeleteFixed(item)} className="tap-scale text-sm underline" style={{ color: "#e88a8a" }}>
              🗑️ Supprimer
            </button>
          )}
        </div>
      )}

      {selected ? (
        <div className="flex items-center gap-2 shrink-0">
          <RoundButton label={`Retirer un ${item.label}`} onClick={() => onSetQty(line, nextQty(item.qty, -1))}>
            −
          </RoundButton>
          <span className="w-8 text-center text-xl font-bold tabular-nums">{item.qty}</span>
          <RoundButton label={`Ajouter un ${item.label}`} tone="red" onClick={() => onSetQty(line, nextQty(item.qty, 1))}>
            +
          </RoundButton>
        </div>
      ) : (
        !editMode && (
          <RoundButton label={`Ajouter ${item.label}`} onClick={() => onSetQty(line, 1)}>
            +
          </RoundButton>
        )
      )}
    </div>
  );
}

export default function QuimperleList({ canEdit = false }) {
  const { menuItems } = useMenu();
  const { categories: menuCategories } = useMenuCategories();
  const { rayons } = useListRayons();
  const { lines } = useListLines();
  const { products } = useListProducts();
  const { hiddenKeys } = useListHidden();

  const [tab, setTab] = useState("fill"); // "fill" | "recap"
  const [openIds, setOpenIds] = useState(() => new Set(["manual"])); // les saisies libres sont dépliées par défaut
  const [editMode, setEditMode] = useState(false);
  const [manualText, setManualText] = useState("");
  const [fixedLabel, setFixedLabel] = useState("");
  const [fixedCategory, setFixedCategory] = useState("Ménage");
  const [error, setError] = useState("");

  const editing = canEdit && editMode;

  const catalog = useMemo(
    () => buildListCatalog({ menuItems, rayons, menuCategories, products, hiddenKeys, includeHidden: editing }),
    [menuItems, rayons, menuCategories, products, hiddenKeys, editing]
  );
  const view = useMemo(() => buildListView(catalog, lines), [catalog, lines]);
  const fixedCategories = useMemo(() => [...new Set(["Ménage", ...products.map((p) => p.category)])], [products]);

  // Toute action d'écriture passe ici : une erreur (réseau, migration pas encore
  // jouée…) est affichée au lieu d'échouer en silence.
  async function run(action) {
    setError("");
    try {
      await action();
    } catch (err) {
      console.error(err);
      setError("Enregistrement impossible — vérifie la connexion et réessaie.");
    }
  }

  const toggleOpen = (id) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const onSetQty = (line, qty) => run(() => setListLineQty(line, qty));
  const onToggleDone = (item) => run(() => setListLineDone(item.key, !item.done));
  const onToggleHidden = (item) => run(() => setListKeyHidden(item.key, !item.hidden));
  const onRayon = (item, rayon) => run(() => setListRayon(item.key, rayon));
  const onDeleteFixed = (item) => {
    if (window.confirm(`Supprimer « ${item.label} » de la liste des produits ?`)) run(() => deleteListProduct(item.ref));
  };

  function addManual(e) {
    e.preventDefault();
    const label = cleanManualLabel(manualText);
    if (!label) return;
    setManualText("");
    const dup = findManualDuplicate(lines, label);
    if (dup) run(() => setListLineQty({ key: dup.key, label: dup.label, category: MANUAL_CATEGORY, manual: true }, nextQty(dup.qty, 1)));
    else run(() => setListLineQty({ key: `manual:${crypto.randomUUID()}`, label, category: MANUAL_CATEGORY, manual: true }, 1));
    setOpenIds((prev) => new Set(prev).add("manual"));
  }

  function addFixed(e) {
    e.preventDefault();
    const label = cleanManualLabel(fixedLabel);
    const category = cleanManualLabel(fixedCategory) || "Ménage";
    if (!label) return;
    setFixedLabel("");
    run(() => addListProduct({ label, category, position: products.length }));
  }

  // « Nouvelle liste du jour » : remplace la liste actuelle par une liste vierge.
  // Si Riec n'a pas tout marqué « préparé », on le dit avant d'effacer.
  function startNewList() {
    if (view.total === 0) return;
    const pending = view.total - view.doneCount;
    const msg =
      pending > 0
        ? `${pending} produit${pending > 1 ? "s" : ""} de la liste actuelle ${pending > 1 ? "n'ont" : "n'a"} pas été marqué${pending > 1 ? "s" : ""} « préparé » par Riec.\n\nCommencer quand même une nouvelle liste ? L'ancienne sera remplacée.`
        : "Commencer une nouvelle liste du jour ? L'ancienne sera remplacée.";
    if (window.confirm(msg)) run(() => clearListLines());
  }

  const recapSections = view.sections.map((s) => ({ ...s, items: s.items.filter((i) => i.qty > 0) })).filter((s) => s.items.length > 0);

  function renderRows(section, items) {
    return (
      <div className="flex flex-col gap-2 px-1 pb-3">
        {items.map((item) => (
          <ProductRow
            key={item.key}
            item={item}
            section={section}
            editMode={editing}
            onSetQty={onSetQty}
            onToggleDone={onToggleDone}
            onToggleHidden={onToggleHidden}
            onRayon={onRayon}
            onDeleteFixed={onDeleteFixed}
          />
        ))}
        {items.length === 0 && <p className="text-sm text-[#a88f78] px-2 py-2">Rien ici pour l'instant — utilise la case en bas de l'écran pour ajouter un produit.</p>}
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="flex-1 overflow-y-auto px-6 pt-4 pb-6">
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
            <div>
              <p className="display-font text-2xl font-bold">🛒 Liste Quimperlé</p>
              <p className="text-sm text-[#a88f78]">Ce qu'il manque à Quimperlé pour demain — Riec prépare.</p>
            </div>
            <div className="flex items-center gap-2">
              {canEdit && tab === "fill" && (
                <button
                  onClick={() => setEditMode((v) => !v)}
                  className="tap-scale text-sm font-bold px-4 py-2 rounded-full border-2"
                  style={editMode ? { background: "#f0c860", borderColor: "#f0c860", color: "#1a120b" } : { borderColor: "#4a3826", color: "#c9b8a4" }}
                >
                  ✏️ Modifier la liste
                </button>
              )}
              <button
                onClick={startNewList}
                disabled={view.total === 0}
                className="tap-scale text-sm font-bold px-4 py-2 rounded-full border-2 disabled:opacity-30"
                style={{ borderColor: "#4a3826", color: "#e88a8a" }}
              >
                🆕 Nouvelle liste du jour
              </button>
            </div>
          </div>

          <div className="flex gap-3 mb-4">
            <button
              onClick={() => setTab("fill")}
              className={`tap-scale flex-1 rounded-full px-5 py-3 font-bold border-2 ${tab === "fill" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}
            >
              ➕ Remplir
            </button>
            <button
              onClick={() => {
                setTab("recap");
                setEditMode(false);
              }}
              className={`tap-scale flex-1 rounded-full px-5 py-3 font-bold border-2 ${tab === "recap" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}
            >
              📋 Récap ({view.total}
              {view.doneCount > 0 ? ` · ${view.doneCount} ✓` : ""})
            </button>
          </div>

          {error && (
            <div className="rounded-xl px-4 py-3 mb-4 text-sm font-semibold" style={{ background: "#3a1a16", color: "#f2b3ab" }}>
              {error}
            </div>
          )}

          {tab === "fill" && (
            <div className="flex flex-col gap-3">
              {view.sections.map((section) => {
                // La section des saisies libres ne s'affiche que si elle contient quelque chose.
                if (section.id === "manual" && section.items.length === 0) return null;
                const open = openIds.has(section.id);
                return (
                  <div key={section.id} className="rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] overflow-hidden">
                    <button
                      onClick={() => toggleOpen(section.id)}
                      className="tap-scale w-full flex items-center gap-3 px-5 py-4 text-left"
                      aria-expanded={open}
                    >
                      <span className="text-3xl">{section.emoji}</span>
                      <span className="display-font text-xl font-bold flex-1">{section.label}</span>
                      {section.selectedCount > 0 && (
                        <span className="rounded-full px-3 py-1 text-sm font-bold" style={{ background: RED, color: "#fff5ea" }}>
                          {section.selectedCount}
                        </span>
                      )}
                      <span className="text-[#a88f78] text-xl">{open ? "▾" : "▸"}</span>
                    </button>
                    {open && renderRows(section, section.items)}
                  </div>
                );
              })}

              {editing && (
                <form onSubmit={addFixed} className="rounded-3xl border-2 border-dashed border-[#4a3826] p-4 flex flex-col gap-2">
                  <p className="font-bold">+ Nouveau produit fixe (ménage, emballage…)</p>
                  <div className="flex gap-2 flex-wrap">
                    <input value={fixedLabel} onChange={(e) => setFixedLabel(e.target.value)} placeholder="Ex. Éponges" className="flex-1 min-w-[10rem] rounded-xl px-4 py-3 outline-none" style={inputStyle} />
                    <input list="fixed-categories" value={fixedCategory} onChange={(e) => setFixedCategory(e.target.value)} placeholder="Catégorie" className="w-40 rounded-xl px-4 py-3 outline-none" style={inputStyle} />
                    <datalist id="fixed-categories">
                      {fixedCategories.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                    <button type="submit" disabled={!fixedLabel.trim()} className="tap-scale rounded-full px-5 py-3 font-bold disabled:opacity-40" style={{ background: RED, color: "#fff5ea" }}>
                      Ajouter
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {tab === "recap" && (
            <div className="flex flex-col gap-4">
              {recapSections.length === 0 && <p className="text-center text-[#a88f78] py-10">La liste est vide. Passe sur « Remplir » pour noter ce qu'il manque.</p>}
              {recapSections.map((section) => (
                <div key={section.id}>
                  <p className="display-font text-lg font-bold mb-2 px-1">
                    {section.emoji} {section.label}
                  </p>
                  {renderRows(section, section.items)}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Saisie libre : un produit qui n'est pas dans la liste (papier toilette, produit temporaire…) */}
      {tab === "fill" && (
        <form onSubmit={addManual} className="px-6 py-3 border-t border-[#3a2b1f] bg-[#1a120b]">
          <div className="max-w-2xl mx-auto flex gap-2">
            <input
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="Un produit qui n'est pas dans la liste ? Écris-le ici (ex. papier toilette)"
              maxLength={80}
              className="flex-1 rounded-xl px-4 py-3 outline-none"
              style={inputStyle}
            />
            <button type="submit" disabled={!cleanManualLabel(manualText)} className="tap-scale rounded-full px-5 py-3 font-bold disabled:opacity-40" style={{ background: RED, color: "#fff5ea" }}>
              + Ajouter
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
