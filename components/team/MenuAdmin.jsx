"use client";

import { useRef, useState } from "react";
import {
  useMenu,
  insertMenuItem,
  updateMenuItem,
  deleteMenuItem,
  uploadMenuPhoto,
  useOptionGroups,
  addOptionGroup,
  deleteOptionGroup,
  addOption,
  removeOption,
  linkOptionGroup,
  updateOptionGroupLink,
  unlinkOptionGroup,
  useMenuCategories,
  setListRayon,
} from "@/lib/data";
import IngredientsList from "./IngredientsList";
import CutoutTool from "./CutoutTool";
import { INGREDIENT_LIST_CATEGORIES, OTHER_INGREDIENTS, ingredientKey } from "@/lib/quimperleList";
import { ADMIN_ONLY_CATEGORIES, eur, newMenuItemId } from "@/lib/menu";

function ingredientNamesFromMenu(menuItems) {
  return menuItems
    .filter((m) => m.cat === "sans")
    .map((m) => m.name.replace("Sans ", ""))
    .sort();
}

const EMPTY_FORM = {
  name: "",
  cat: "pizza",
  price: "",
  ingredients: [],
  photoUrl: "",
  dineInOnly: false,
  takeawayOnly: false,
  staffOnly: false,
  featured: false,
  serviceRestriction: null, // null | "midi" | "soir"
};

// Éditeur des sous-catégories (« options ») d'un produit : rattacher / créer une
// sous-catégorie, régler son nombre de choix et son caractère obligatoire,
// ajouter / retirer ses options. Une sous-catégorie peut être partagée entre
// plusieurs produits — d'où « Détacher » (retire le lien) distinct de la
// suppression complète.
function OptionGroupsEditor({ menuItemId, inputStyle }) {
  const { groups: allGroups, forItem } = useOptionGroups();
  const attached = forItem(menuItemId, false);
  const attachedIds = new Set(attached.map((g) => g.id));
  const attachable = allGroups.filter((g) => !attachedIds.has(g.id));

  const [newGroupName, setNewGroupName] = useState("");
  const [attachId, setAttachId] = useState("");
  const [optDraft, setOptDraft] = useState({}); // { [groupId]: string }
  const [confirmDelete, setConfirmDelete] = useState(null); // groupId

  async function createGroup() {
    const n = newGroupName.trim();
    if (!n) return;
    try {
      const id = await addOptionGroup(n);
      await linkOptionGroup(menuItemId, id, { choices: 1, required: true });
      setNewGroupName("");
    } catch (err) {
      console.error(err);
      alert("Échec de la création de la sous-catégorie.");
    }
  }
  function attachExisting() {
    if (!attachId) return;
    linkOptionGroup(menuItemId, attachId, { choices: 1, required: true }).catch((err) => console.error(err));
    setAttachId("");
  }
  function addOpt(g) {
    const n = (optDraft[g.id] || "").trim();
    if (!n) return;
    if (!g.options.some((o) => o.name.toLowerCase() === n.toLowerCase())) {
      addOption(g.id, n).catch((err) => console.error(err));
    }
    setOptDraft((d) => ({ ...d, [g.id]: "" }));
  }

  return (
    <div className="space-y-3">
      {attached.map((g) => (
        <div key={g.id} className="rounded-lg border border-[#3a2b1f] bg-[#211712] p-3">
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="font-bold text-sm">{g.name}</div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => unlinkOptionGroup(g.linkId).catch((err) => console.error(err))}
                className="tap-scale text-xs font-bold rounded-full px-3 py-1.5 border-2 border-[#3a2b1f] text-[#c9b8a4]"
              >
                Détacher
              </button>
              {confirmDelete === g.id ? (
                <button
                  onClick={() => {
                    deleteOptionGroup(g.id).catch((err) => console.error(err));
                    setConfirmDelete(null);
                  }}
                  className="tap-scale text-xs font-bold rounded-full px-3 py-1.5"
                  style={{ background: "#C0392B", color: "#fff5ea" }}
                >
                  Supprimer partout ?
                </button>
              ) : (
                <button onClick={() => setConfirmDelete(g.id)} className="tap-scale text-xs text-red-400 font-bold">
                  🗑
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 mb-2">
            <label className="text-xs text-[#a88f78] flex items-center gap-2">
              Nombre de choix
              <input
                type="number"
                min={1}
                value={g.choices}
                onChange={(e) =>
                  updateOptionGroupLink(g.linkId, { choices: Math.max(1, parseInt(e.target.value, 10) || 1) }).catch((err) =>
                    console.error(err)
                  )
                }
                className="w-16 rounded-lg px-2 py-1 text-sm"
                style={inputStyle}
              />
            </label>
            <button
              onClick={() => updateOptionGroupLink(g.linkId, { required: !g.required }).catch((err) => console.error(err))}
              className="tap-scale rounded-full px-3 py-1.5 text-xs font-bold border-2"
              style={g.required ? { borderColor: "#C0392B", background: "#2c1c14", color: "#fff5ea" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
            >
              {g.required ? "✓ Choix obligatoire" : "Choix facultatif"}
            </button>
          </div>

          <div className="flex flex-wrap gap-2 mb-2">
            {g.options.map((o) => (
              <span
                key={o.id}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold border-2 border-[#3a2b1f] text-[#c9b8a4]"
              >
                {o.name}
                <button
                  onClick={() => removeOption(o.id).catch((err) => console.error(err))}
                  className="tap-scale text-red-400"
                  aria-label={`Retirer ${o.name}`}
                >
                  ✕
                </button>
              </span>
            ))}
            {g.options.length === 0 && <span className="text-xs text-[#5a4a3a]">Aucune option pour l'instant.</span>}
          </div>

          <div className="flex gap-2">
            <input
              value={optDraft[g.id] || ""}
              onChange={(e) => setOptDraft((d) => ({ ...d, [g.id]: e.target.value }))}
              onKeyDown={(e) => e.key === "Enter" && addOpt(g)}
              placeholder="Nouvelle option (ex. Menthe)"
              className="flex-1 rounded-lg px-3 py-2 text-sm"
              style={inputStyle}
            />
            <button
              onClick={() => addOpt(g)}
              disabled={!(optDraft[g.id] || "").trim()}
              className="tap-scale rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-40"
              style={{ background: "#C0392B", color: "#fff5ea" }}
            >
              + Ajouter
            </button>
          </div>
        </div>
      ))}

      <div className="flex gap-2">
        <input
          value={newGroupName}
          onChange={(e) => setNewGroupName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && createGroup()}
          placeholder="Nouvelle sous-catégorie (ex. Cuisson)"
          className="flex-1 rounded-lg px-3 py-2 text-sm"
          style={inputStyle}
        />
        <button
          onClick={createGroup}
          disabled={!newGroupName.trim()}
          className="tap-scale rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-40"
          style={{ background: "#C0392B", color: "#fff5ea" }}
        >
          + Nouvelle
        </button>
      </div>

      {attachable.length > 0 && (
        <div className="flex gap-2">
          <select value={attachId} onChange={(e) => setAttachId(e.target.value)} className="flex-1 rounded-lg px-3 py-2 text-sm" style={inputStyle}>
            <option value="">Rattacher une sous-catégorie existante…</option>
            {attachable.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            onClick={attachExisting}
            disabled={!attachId}
            className="tap-scale rounded-lg px-4 py-2 text-sm font-bold disabled:opacity-40 border-2 border-[#3a2b1f] text-[#c9b8a4]"
          >
            Rattacher
          </button>
        </div>
      )}
    </div>
  );
}

export default function MenuAdmin({ canEdit = false }) {
  const { menuItems } = useMenu();
  // Toutes les catégories (même désactivées, pour gérer leurs produits) + suppléments
  // (voir ADMIN_ONLY_CATEGORIES) : gérables depuis cet écran, jamais un onglet de commande client.
  const { allCategories } = useMenuCategories();
  const MENU_ADMIN_CATEGORIES = [...allCategories, ...ADMIN_ONLY_CATEGORIES];
  const [browseCat, setBrowseCat] = useState("pizza");
  const [editingId, setEditingId] = useState(null); // null = mode création
  const [form, setForm] = useState(EMPTY_FORM);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [cutoutOpen, setCutoutOpen] = useState(false);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState(null);
  const [addingIngredient, setAddingIngredient] = useState(false);
  const [newIngredientName, setNewIngredientName] = useState("");
  const [newIngredientRayon, setNewIngredientRayon] = useState("");
  const [showIngredients, setShowIngredients] = useState(false);
  const formRef = useRef(null);

  const ingredientNames = ingredientNamesFromMenu(menuItems);

  // Un "ingrédient" sélectionnable pour une pizza est en réalité un produit de
  // la catégorie "sans" (voir ingredientNamesFromMenu) — c'est ce même produit
  // qui alimente aussi le bouton "Sans X" du retrait d'ingrédient côté client
  // (PizzaCustomizeModal). Créer directement ici évite de passer par tout le
  // formulaire "nouveau produit" juste pour ajouter un nom à la liste.
  async function createIngredient() {
    const trimmed = newIngredientName.trim();
    if (!trimmed) return;
    const name = `Sans ${trimmed}`;
    try {
      await insertMenuItem({ id: newMenuItemId("sans", name), name, price: 0, cat: "sans" });
      if (newIngredientRayon) await setListRayon(ingredientKey(trimmed), newIngredientRayon);
      setNewIngredientName("");
      setNewIngredientRayon("");
      setAddingIngredient(false);
    } catch (err) {
      console.error(err);
      alert("Échec de la création de l'ingrédient.");
    }
  }
  const items = menuItems.filter((m) => m.cat === browseCat).sort((a, b) => a.name.localeCompare(b.name));

  function startEdit(item) {
    setEditingId(item.id);
    setConfirmingDeleteId(null);
    setForm({
      name: item.name,
      cat: item.cat,
      price: String(item.price),
      ingredients: item.ingredients || [],
      photoUrl: item.photoUrl || "",
      dineInOnly: item.dineInOnly || false,
      takeawayOnly: item.takeawayOnly || false,
      staffOnly: item.staffOnly || false,
      featured: item.featured || false,
      serviceRestriction: item.serviceRestriction || null,
    });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function cancelEdit() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  function toggleIngredient(n) {
    setForm((f) => ({ ...f, ingredients: f.ingredients.includes(n) ? f.ingredients.filter((x) => x !== n) : [...f.ingredients, n] }));
  }

  async function handleCutoutDone(file) {
    setCutoutOpen(false);
    setPhotoLoading(true);
    try {
      const url = await uploadMenuPhoto(file);
      setForm((f) => ({ ...f, photoUrl: url }));
    } catch (err) {
      console.error(err);
      alert("Échec de l'envoi de la photo détourée — réessaie.");
    } finally {
      setPhotoLoading(false);
    }
  }

  async function handleFile(e) {
    const file = e.target.files[0];
    if (!file) return;
    setPhotoLoading(true);
    try {
      const url = await uploadMenuPhoto(file);
      setForm((f) => ({ ...f, photoUrl: url }));
    } catch (err) {
      console.error(err);
      alert("Échec de l'envoi de la photo — réessaie, ou colle un lien à la place ci-dessous.");
    } finally {
      setPhotoLoading(false);
    }
  }

  async function save() {
    if (!form.name.trim() || form.price === "") return;
    const payload = {
      name: form.name.trim(),
      price: parseFloat(form.price) || 0,
      cat: form.cat,
      ingredients: form.cat === "pizza" ? form.ingredients : undefined,
      photoUrl: form.photoUrl.trim() || null,
      dineInOnly: form.dineInOnly,
      takeawayOnly: form.takeawayOnly,
      staffOnly: form.staffOnly,
      featured: form.featured,
      serviceRestriction: form.serviceRestriction,
    };
    try {
      if (editingId) {
        await updateMenuItem(editingId, payload);
      } else {
        await insertMenuItem({ id: newMenuItemId(form.cat, form.name), ...payload });
      }
      setBrowseCat(form.cat);
      cancelEdit();
    } catch (err) {
      console.error(err);
      alert("Échec de l'enregistrement du produit.");
    }
  }

  function removeItem(id) {
    deleteMenuItem(id).catch((err) => console.error(err));
    setConfirmingDeleteId(null);
    if (editingId === id) cancelEdit();
  }

  const inputStyle = { background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" };

  if (!canEdit) {
    return (
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="rounded-2xl border border-[#3a2b1f] bg-[#211712] p-4 mb-6 text-sm text-[#a88f78]">
          ℹ️ Le menu est désormais géré depuis l'espace Direction. Cette page est en lecture seule.
        </div>

        <div className="flex gap-3 mb-5 overflow-x-auto">
          {MENU_ADMIN_CATEGORIES.map((c) => (
            <button
              key={c.key}
              onClick={() => setBrowseCat(c.key)}
              className={`tap-scale shrink-0 rounded-full px-5 py-2 font-bold border-2 text-sm ${browseCat === c.key ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}
            >
              {c.emoji} {c.label}
            </button>
          ))}
        </div>

        <div className="font-bold mb-3">
          {MENU_ADMIN_CATEGORIES.find((c) => c.key === browseCat)?.label} ({items.length})
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {items.map((item) => (
            <div key={item.id} className="rounded-xl border border-[#3a2b1f] bg-[#211712] p-4">
              <div className="font-bold truncate">{item.name}</div>
              <div className="text-xs text-[#a88f78]">
                {eur(item.price)}
                {item.photoUrl ? " · 📷" : ""}
                {item.ingredients?.length ? ` · ${item.ingredients.length} ingr.` : ""}
                {item.dineInOnly ? " · 🍽️ sur place" : ""}
                {item.takeawayOnly ? " · 🥡 à emporter" : ""}
                {item.staffOnly ? " · 👥 équipe" : ""}
                {item.serviceRestriction === "midi" ? " · ☀️ midi" : ""}
                {item.serviceRestriction === "soir" ? " · 🌙 soir" : ""}
                {item.featured ? " · ★ mis en avant" : ""}
              </div>
            </div>
          ))}
          {items.length === 0 && <p className="text-[#8a7561]">Aucun produit dans cette catégorie.</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-6 py-4">
      <div className="rounded-2xl border border-[#3a2b1f] bg-[#211712] p-4 mb-4">
        {addingIngredient ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#a88f78] uppercase font-bold shrink-0">Nouvel ingrédient</span>
            <input
              autoFocus
              value={newIngredientName}
              onChange={(e) => setNewIngredientName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && createIngredient()}
              placeholder="Ex. Roquette"
              className="flex-1 min-w-[160px] rounded-lg px-3 py-2 text-sm"
              style={inputStyle}
            />
            <select
              value={newIngredientRayon}
              onChange={(e) => setNewIngredientRayon(e.target.value)}
              className="rounded-lg px-3 py-2 text-sm"
              style={inputStyle}
            >
              <option value="">Rayon : {OTHER_INGREDIENTS}</option>
              {INGREDIENT_LIST_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button onClick={createIngredient} className="tap-scale rounded-full px-4 py-2 text-sm font-bold" style={{ background: "#C0392B", color: "#fff5ea" }}>
              Créer
            </button>
            <button
              onClick={() => {
                setAddingIngredient(false);
                setNewIngredientName("");
                setNewIngredientRayon("");
              }}
              className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2 border-[#3a2b1f]"
            >
              Annuler
            </button>
          </div>
        ) : (
          <button onClick={() => setAddingIngredient(true)} className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2 border-[#3a2b1f]">
            + Créer un nouvel ingrédient
          </button>
        )}
        <div className="mt-3">
          <button onClick={() => setShowIngredients((v) => !v)} className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2 border-[#3a2b1f]">
            {showIngredients ? "▾ Liste des ingrédients" : "▸ Liste des ingrédients"}
          </button>
        </div>
        {showIngredients && <IngredientsList menuItems={menuItems} />}
        <div className="text-xs text-[#5a4a3a] mt-2">
          Ajoute un nom à la liste ci-dessous, pour pouvoir le sélectionner sur une pizza — sans avoir à créer tout un
          produit.
        </div>
      </div>

      <div ref={formRef} className={`rounded-2xl border p-5 mb-8 ${editingId ? "border-[#C0392B]" : "border-[#3a2b1f]"}`}>
        <div className="font-bold mb-4">{editingId ? `Modifier « ${form.name} »` : "Créer un nouveau produit"}</div>

        <div className="mb-4">
          <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Nom du produit</div>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex. Tartufo" className="w-full rounded-lg px-3 py-3" style={inputStyle} />
        </div>

        <div className="mb-4">
          <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Catégorie</div>
          <div className="flex flex-wrap gap-2">
            {MENU_ADMIN_CATEGORIES.map((c) => (
              <button
                key={c.key}
                onClick={() => setForm({ ...form, cat: c.key })}
                className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
                style={form.cat === c.key ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
              >
                {c.emoji} {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mb-4">
          <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Prix (€)</div>
          <input value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} type="number" step="0.1" placeholder="Ex. 15.5" className="w-40 rounded-lg px-3 py-3" style={inputStyle} />
        </div>

        <div className="mb-4">
          <button
            onClick={() => setForm({ ...form, dineInOnly: !form.dineInOnly })}
            className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
            style={form.dineInOnly ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
          >
            {form.dineInOnly ? "✓ " : ""}🍽️ Disponible sur place uniquement
          </button>
          <div className="text-xs text-[#5a4a3a] mt-1">Masqué quand le client ou la table choisit "À emporter".</div>
        </div>

        <div className="mb-4">
          <button
            onClick={() => setForm({ ...form, takeawayOnly: !form.takeawayOnly })}
            className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
            style={form.takeawayOnly ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
          >
            {form.takeawayOnly ? "✓ " : ""}🥡 Disponible à emporter uniquement
          </button>
          <div className="text-xs text-[#5a4a3a] mt-1">Masqué quand le client ou la table choisit "Sur place".</div>
        </div>

        <div className="mb-4">
          <button
            onClick={() => setForm({ ...form, staffOnly: !form.staffOnly })}
            className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
            style={form.staffOnly ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
          >
            {form.staffOnly ? "✓ " : ""}👥 Disponible uniquement pour l'espace équipe
          </button>
          <div className="text-xs text-[#5a4a3a] mt-1">Jamais visible côté client (borne, lien /commande, lien /sat) — seulement en prise de commande, édition et commande programmée.</div>
        </div>

        <div className="mb-4">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setForm({ ...form, serviceRestriction: form.serviceRestriction === "midi" ? null : "midi" })}
              className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
              style={form.serviceRestriction === "midi" ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
            >
              {form.serviceRestriction === "midi" ? "✓ " : ""}☀️ Uniquement pour le service du midi
            </button>
            <button
              onClick={() => setForm({ ...form, serviceRestriction: form.serviceRestriction === "soir" ? null : "soir" })}
              className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
              style={form.serviceRestriction === "soir" ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
            >
              {form.serviceRestriction === "soir" ? "✓ " : ""}🌙 Uniquement pour le service du soir
            </button>
          </div>
          <div className="text-xs text-[#5a4a3a] mt-1">
            Masqué partout où l'on commande tant que ce service n'est pas ouvert (d'après les services de l'écran Réservations) — jour de fermeture inclus. Les deux boutons sont exclusifs ; aucun des deux = tous les services.
          </div>
        </div>

        <div className="mb-4">
          <button
            onClick={() => setForm({ ...form, featured: !form.featured })}
            className="tap-scale rounded-full px-4 py-2 text-sm font-bold border-2"
            style={form.featured ? { borderColor: "#e8622c", background: "#2c1c14" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
          >
            {form.featured ? "✓ " : ""}★ Mettre en avant (badge « Best-seller »)
          </button>
          <div className="text-xs text-[#5a4a3a] mt-1">Affiche un badge sur la carte du produit dans l'écran client (kiosque + click & collect).</div>
        </div>

        <div className="mb-4 rounded-xl border border-[#3a2b1f] bg-[#1a120b] p-4">
          <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Sous-catégories</div>
          <div className="text-xs text-[#5a4a3a] mb-3">
            Parfums, cuisson, taille… Le client choisit une ou plusieurs options à la commande (sans effet sur le prix).
            Une même sous-catégorie peut être partagée entre plusieurs produits.
          </div>
          {editingId ? (
            <OptionGroupsEditor menuItemId={editingId} inputStyle={inputStyle} />
          ) : (
            <div className="text-xs text-[#5a4a3a]">
              Enregistre d'abord le produit pour pouvoir lui ajouter des sous-catégories.
            </div>
          )}
        </div>

        {form.cat === "pizza" && (
          <div className="mb-4">
            <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Ingrédients (pour permettre "retirer un ingrédient")</div>
            <div className="flex flex-wrap gap-2">
              {ingredientNames.map((n) => {
                const on = form.ingredients.includes(n);
                return (
                  <button
                    key={n}
                    onClick={() => toggleIngredient(n)}
                    className="tap-scale rounded-full px-3 py-1.5 text-xs font-bold border-2"
                    style={on ? { borderColor: "#C0392B", background: "#2c1c14", color: "#fff5ea" } : { borderColor: "#3a2b1f", color: "#a88f78" }}
                  >
                    {on ? "✓ " : ""}
                    {n}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mb-5">
          <div className="text-xs text-[#a88f78] uppercase font-bold mb-1">Photo (visible uniquement côté client)</div>
          <input type="file" accept="image/*" onChange={handleFile} className="w-full rounded-lg px-3 py-3 mb-2 text-sm" style={inputStyle} />
          {photoLoading && <p className="text-xs text-[#a88f78]">Envoi de la photo…</p>}
          {form.photoUrl && !photoLoading && <img src={form.photoUrl} alt="aperçu" className="w-full h-32 object-cover rounded-lg" />}
          <button
            type="button"
            onClick={() => setCutoutOpen(true)}
            disabled={photoLoading}
            className="tap-scale w-full rounded-lg py-3 text-sm font-bold mt-2 disabled:opacity-50"
            style={{ background: "#2c1c14", border: "1px solid #5a4a3a", color: "#f5ebdd" }}
          >
            Détourer le fond de la photo
          </button>
          {cutoutOpen && <CutoutTool initialUrl={form.photoUrl && form.photoUrl.startsWith("http") ? form.photoUrl : ""} onDone={handleCutoutDone} onClose={() => setCutoutOpen(false)} />}
          <div className="text-xs text-[#5a4a3a] mt-2 mb-1">Le sélecteur ci-dessus ne marche pas ? Colle un lien à la place :</div>
          <input
            value={form.photoUrl && form.photoUrl.startsWith("http") ? form.photoUrl : ""}
            onChange={(e) => setForm({ ...form, photoUrl: e.target.value })}
            placeholder="https://..."
            className="w-full rounded-lg px-3 py-3 text-sm"
            style={inputStyle}
          />
        </div>

        <div className="flex gap-3">
          <button onClick={save} className="tap-scale flex-1 rounded-xl py-4 font-bold" style={{ background: "#C0392B", color: "#fff5ea" }}>
            {editingId ? "Enregistrer les modifications" : "Ajouter au menu"}
          </button>
          {editingId && (
            <button onClick={cancelEdit} className="tap-scale rounded-xl py-4 px-5 font-bold border-2 border-[#3a2b1f]">
              Annuler
            </button>
          )}
        </div>
      </div>

      <div className="flex gap-3 mb-5 overflow-x-auto">
        {MENU_ADMIN_CATEGORIES.map((c) => (
          <button
            key={c.key}
            onClick={() => setBrowseCat(c.key)}
            className={`tap-scale shrink-0 rounded-full px-5 py-2 font-bold border-2 text-sm ${browseCat === c.key ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}
          >
            {c.emoji} {c.label}
          </button>
        ))}
      </div>

      <div className="font-bold mb-3">
        {MENU_ADMIN_CATEGORIES.find((c) => c.key === browseCat)?.label} ({items.length})
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {items.map((item) => (
          <div key={item.id} className="rounded-xl border border-[#3a2b1f] bg-[#211712] p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold truncate">{item.name}</div>
              <div className="text-xs text-[#a88f78]">
                {eur(item.price)}
                {item.photoUrl ? " · 📷" : ""}
                {item.ingredients?.length ? ` · ${item.ingredients.length} ingr.` : ""}
                {item.dineInOnly ? " · 🍽️ sur place" : ""}
                {item.takeawayOnly ? " · 🥡 à emporter" : ""}
                {item.staffOnly ? " · 👥 équipe" : ""}
                {item.serviceRestriction === "midi" ? " · ☀️ midi" : ""}
                {item.serviceRestriction === "soir" ? " · 🌙 soir" : ""}
                {item.featured ? " · ★ mis en avant" : ""}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button onClick={() => startEdit(item)} className="tap-scale text-xs font-bold rounded-full px-3 py-2 border-2 border-[#3a2b1f]">
                ✏️ Modifier
              </button>
              {confirmingDeleteId === item.id ? (
                <button onClick={() => removeItem(item.id)} className="tap-scale text-xs font-bold rounded-full px-3 py-2" style={{ background: "#C0392B", color: "#fff5ea" }}>
                  Confirmer ?
                </button>
              ) : (
                <button onClick={() => setConfirmingDeleteId(item.id)} className="tap-scale text-xs text-red-400 font-bold">
                  Supprimer
                </button>
              )}
            </div>
          </div>
        ))}
        {items.length === 0 && <p className="text-[#8a7561]">Aucun produit dans cette catégorie.</p>}
      </div>
    </div>
  );
}
