"use client";

import { useState, useEffect, useMemo } from "react";
import { fetchLoyaltyCustomerById, updateOrder, assignTakeawayNumber, useServiceTypeSettings, useCategoryOrder, useTables } from "@/lib/data";
import { eur, noteIcon } from "@/lib/menu";
import { tableDisplayName, tableDisplayLabel, findOpenDineInOrderForTables, cartSignature,lineUnitPrice, remainingForSlot, parseMinutes, formatSlotAllocations, computeSlotOptions, restrictSlotsForCart, conflictingCartItem, earliestSlotPlan, backwardFillPlanWithScheduled, kitchenPendingQty, TAKEAWAY_SERVICE_TYPE, IMMEDIATE_TAKEAWAY_SERVICE_TYPE, isTakeawayLike, isOrderPaid, countOvenItems } from "@/lib/business";
import OrderScreen from "../OrderScreen";
import PizzaCustomizeModal from "../PizzaCustomizeModal";
import FlavorModal from "../FlavorModal";
import ServiceConflictBanner from "../ServiceConflictBanner";

import { LoyaltyLookupButton, LoyaltyLinkedChip } from "./LoyaltyAccountPicker";

const inputStyle = { background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" };

const SERVICE_OPTIONS = [
  { value: "🍽️ Sur place", enabledKey: "dineInEnabled" },
  { value: TAKEAWAY_SERVICE_TYPE, enabledKey: "takeawayEnabled" },
  { value: IMMEDIATE_TAKEAWAY_SERVICE_TYPE, enabledKey: "takeawayEnabled" },
];

export default function EditOrderModal({ order, menu, orders, slots, ruptures, dessertStock, pizzaStock, onClose }) {
  const { serviceTypeSettings } = useServiceTypeSettings();
  const { categoryOrder } = useCategoryOrder();
  const [view, setView] = useState("summary"); // summary | add | slot
  const [activeCat, setActiveCat] = useState("pizza");
  const [items, setItems] = useState(order.items);
  const [serviceType, setServiceType] = useState(order.serviceType);
  const [name, setName] = useState(order.name);
  // Compte fidélité rattaché (loupe à côté du nom). `loyaltyDirty` : n'écrit la
  // colonne que si l'équipe a changé quelque chose.
  const [loyaltyCustomer, setLoyaltyCustomer] = useState(null);
  const [loyaltyDirty, setLoyaltyDirty] = useState(false);
  useEffect(() => {
    if (!order.loyaltyCustomerId) return;
    let cancelled = false;
    fetchLoyaltyCustomerById(order.loyaltyCustomerId)
      .then((c) => {
        if (!cancelled) setLoyaltyCustomer((cur) => cur || c);
      })
      .catch((e) => console.error(e));
    return () => {
      cancelled = true;
    };
  }, [order.loyaltyCustomerId]);
  const { tables } = useTables();
  // Sur place : tables cochées + texte libre (hors registre), comme à la prise
  // de commande (StaffOrderFlow). Une ancienne commande sans table rattachée
  // reprend son nom comme texte libre, sauf si c'était un client à emporter
  // (son nom est alors un prénom, pas une table).
  const [selectedTableIds, setSelectedTableIds] = useState(order.tableIds || []);
  const [otherTableLabel, setOtherTableLabel] = useState(
    order.tableLabel ||
      (!isTakeawayLike(order.serviceType) && !(order.tableIds || []).length && order.name && order.name !== "Commande équipe" ? order.name : "")
  );
  const [note, setNote] = useState(order.note || "");
  const [selectedSlot, setSelectedSlot] = useState(
    order.slotAllocations && order.slotAllocations.length === 1 ? { id: order.slotAllocations[0].slotId, label: order.slotAllocations[0].label } : null
  );
  // Distingue "selectedSlot pré-rempli depuis l'unique créneau déjà en
  // place" (juste un affichage par défaut) d'un vrai choix de l'équipe via
  // le bouton "Changer" — sans ça, changer seulement le nombre de pizzas
  // d'une commande programmée réaffecterait tout le nouveau total sur ce
  // seul ancien créneau, écrasant sa vraie répartition multi-créneaux.
  const [slotManuallyChanged, setSlotManuallyChanged] = useState(false);
  const [customizing, setCustomizing] = useState(null);
  const [flavoring, setFlavoring] = useState(null);
  const [saving, setSaving] = useState(false);
  const [serviceConflict, setServiceConflict] = useState(null);
  // Créneaux de la commande qui dépassent leur capacité : non null tant que
  // l'équipe doit confirmer (avec l'accord du pizzaiolo) qu'elle force.
  const [forceWarning, setForceWarning] = useState(null);

  const availableServiceOptions = SERVICE_OPTIONS.filter((o) => serviceTypeSettings[o.enabledKey] || o.value === order.serviceType);

  // Sur mobile, si la page équipe derrière la modale reste défilable, le
  // geste de glissement tactile est parfois capté par la page plutôt que par
  // la liste de produits — la barre de défilement de la modale existe mais
  // ne répond plus. On bloque donc le défilement de la page tant que la
  // modale est ouverte.
  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, []);

  const pizzaCount = countOvenItems(items);
  const total = items.reduce((s, i) => s + lineUnitPrice(i) * i.qty, 0);

  // Vignettes de tables : tables actives du registre (+ celles déjà cochées
  // sur la commande, même désactivées depuis), triées par nom naturel.
  const tableCollator = useMemo(() => new Intl.Collator("fr", { numeric: true, sensitivity: "base" }), []);
  const pickableTables = useMemo(
    () =>
      tables
        .filter((t) => t.active || selectedTableIds.includes(t.id))
        .sort((a, b) => tableCollator.compare(tableDisplayName(a), tableDisplayName(b))),
    [tables, selectedTableIds, tableCollator]
  );
  const useTableChips = !isTakeawayLike(serviceType) && pickableTables.length > 0;
  // Une seule commande ouverte par table : on repère celles déjà prises par une
  // autre commande (la commande en cours d'édition n'est jamais comptée).
  const otherOrders = useMemo(() => orders.filter((o) => o.id !== order.id), [orders, order.id]);
  const orderIsOpen = order.status !== "servie" && !isOrderPaid(order);
  function takenByOtherOrder(tableId) {
    return findOpenDineInOrderForTables(otherOrders, { tableIds: [tableId] });
  }
  function toggleTableId(id) {
    setSelectedTableIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  // Un article déjà marqué "servi" (boisson pointée sur l'écran Boissons,
  // pizza déjà envoyée en cuisine...) forme une ligne à part : on ne
  // fusionne jamais un ajout dedans, sinon la nouvelle quantité hériterait
  // du statut "déjà servi" et disparaîtrait des écrans équipe.
  // Un produit "service midi/soir uniquement" ne peut pas rejoindre une
  // commande qui contient déjà un produit de l'autre service — voir
  // conflictingCartItem.
  function blockedByServiceConflict(item) {
    const conflict = conflictingCartItem(items, item);
    if (!conflict) return false;
    setServiceConflict(
      `"${item.name}" est réservé au service ${item.serviceRestriction === "midi" ? "midi" : "soir"}, mais la commande contient déjà "${conflict.name}" (service ${conflict.serviceRestriction}).`
    );
    return true;
  }
  // `extra` (facultatif, formules) : { modifiers, itemNote } d'une pizza personnalisée.
  function addItem(item, note, extra) {
    if (blockedByServiceConflict(item)) return;
    const mods = extra?.modifiers || [];
    const itemNote = extra?.itemNote || null;
    setItems((prev) => {
      // Une ligne déjà notée (note libre par produit) ne fusionne jamais un
      // nouvel ajout identique — sa note ne doit pas déteindre sur d'autres.
      const existing = prev.find((i) => !i.served && !i.itemNote && !itemNote && cartSignature(i.id, i.note, i.modifiers) === cartSignature(item.id, note, mods));
      if (existing) return prev.map((i) => (i === existing ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { ...item, qty: 1, note: note || null, itemNote, modifiers: mods }];
    });
  }
  function addCustomizedPizza(pizzaItem, removedItems, addedItems, itemNote) {
    if (blockedByServiceConflict(pizzaItem)) {
      setCustomizing(null);
      return;
    }
    const modifiers = [
      ...removedItems.map((i) => ({ name: i.name, price: i.price })),
      ...addedItems.map((i) => ({ name: i.name, price: i.price })),
    ];
    setItems((prev) => {
      const sig = cartSignature(pizzaItem.id, null, modifiers);
      const existing = prev.find((i) => !i.served && !i.itemNote && !itemNote && cartSignature(i.id, i.note, i.modifiers) === sig);
      if (existing) return prev.map((i) => (i === existing ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { ...pizzaItem, qty: 1, note: null, itemNote: itemNote || null, modifiers }];
    });
    setCustomizing(null);
  }
  function changeQty(id, note, modifiers, delta, itemNote) {
    const sig = cartSignature(id, note, modifiers) + "|" + (itemNote || "");
    setItems((prev) => prev.map((i) => (!i.served && cartSignature(i.id, i.note, i.modifiers) + "|" + (i.itemNote || "") === sig ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0));
  }
  function updateItemNote(index, value) {
    setItems((prev) => prev.map((i, idx) => (idx === index ? { ...i, itemNote: value } : i)));
  }
  // Reprendre un article déjà servi (le client en veut un autre) — repart
  // sur une ligne neuve non servie, sans modificateurs ni note conservés.
  function reorderItem(i) {
    addItem({ id: i.id, name: i.name, price: i.price, cat: i.cat });
  }

  async function save(forceConfirmed = false) {
    // "À emporter tout de suite" ne réserve jamais de créneau, quel que soit
    // ce que la commande avait avant (ex. bascule depuis sur place). Idem pour
    // "Sur place" si le pizzaiolo a désactivé le décompte des créneaux pour ce
    // type de service (voir SlotsAdmin) — le pâton reste décompté dans tous
    // les cas via pizzaCount.
    const dineInSkipsSlot = serviceType === "🍽️ Sur place" && serviceTypeSettings.dineInCountsTowardSlots === false;
    // Commande programmée dont l'équipe change le créneau : l'heure visée
    // doit suivre, sinon le recalcul automatique (voir TeamSpace) remet la
    // commande sur son ancienne heure juste après l'enregistrement.
    const scheduledTime = order.scheduledTime && slotManuallyChanged && selectedSlot ? selectedSlot.label : order.scheduledTime;
    let finalSlotAllocations =
      pizzaCount <= 0 || serviceType === IMMEDIATE_TAKEAWAY_SERVICE_TYPE || dineInSkipsSlot
        ? []
        : scheduledTime
        ? // Commande programmée : on reste ancré sur l'horaire visé (celui du
          // client, ou le nouveau choisi par l'équipe), quel que soit le nombre de pizzas actuel — jamais un
          // simple report brut de l'ancien créneau avec la nouvelle
          // quantité, qui écraserait sa vraie répartition multi-créneaux
          // dès la moindre modification (voir backwardFillPlanWithScheduled).
          backwardFillPlanWithScheduled(orders.filter((o) => o.id !== order.id), slots, scheduledTime, pizzaCount)
        : selectedSlot
        ? [{ slotId: selectedSlot.id, label: selectedSlot.label, qty: pizzaCount }]
        : order.slotAllocations || [];
    if (
      pizzaCount > 0 &&
      !selectedSlot &&
      finalSlotAllocations.length === 0 &&
      !order.scheduledTime &&
      serviceType !== IMMEDIATE_TAKEAWAY_SERVICE_TYPE &&
      !dineInSkipsSlot
    ) {
      // Créneau manquant (commande sans pizza à l'origine puis pizzas
      // ajoutées, ou bascule de service type) — sur place comme à emporter :
      // on réserve automatiquement le créneau le plus proche, comme à la
      // prise de commande initiale, plutôt que de laisser ces pizzas ne
      // jamais décompter aucun créneau (voir bug du 27/09/2026, Luigi).
      const otherOrders = orders.filter((o) => o.id !== order.id);
      const choice = computeSlotOptions(otherOrders, restrictSlotsForCart(slots, items), pizzaCount);
      finalSlotAllocations = earliestSlotPlan(choice, pizzaCount) || [];
    }
    // Même garde-fou qu'à la prise de commande (SlotScreen) : si un créneau
    // n'a pas la place pour les pizzas de cette commande, on demande
    // confirmation (accord du pizzaiolo) au lieu de laisser le serveur
    // refuser l'enregistrement. Une commande déjà forcée sur ce créneau, dont
    // la quantité n'augmente pas, ne redemande rien à chaque modification.
    const prevQtyOnSlot = (slotId) => (order.slotAllocations || []).find((a) => a.slotId === slotId)?.qty || 0;
    const overSlots = finalSlotAllocations.filter((a) => {
      const slot = slots.find((sl) => sl.id === a.slotId);
      return slot ? a.qty > remainingForSlot(otherOrders, slot, slots) : false;
    });
    const needsConfirmation = overSlots.some((a) => !(order.slotForced && a.qty <= prevQtyOnSlot(a.slotId)));
    if (needsConfirmation && !forceConfirmed) {
      setForceWarning(overSlots.map((a) => a.label));
      return;
    }
    const wasTakeaway = isTakeawayLike(order.serviceType);
    const isTakeawayNow = isTakeawayLike(serviceType);
    const sortedTableIds = [...selectedTableIds].sort();
    if (useTableChips && orderIsOpen && serviceType === "🍽️ Sur place" && sortedTableIds.length > 0) {
      const clash = findOpenDineInOrderForTables(otherOrders, { tableIds: sortedTableIds });
      if (clash) {
        alert(`Cette table est déjà prise par une autre commande en cours (« ${clash.name} »). Choisis une autre table ou termine d'abord l'autre commande.`);
        return;
      }
    }
    setSaving(true);
    try {
      const cleanedItems = items.map((it) => ({ ...it, itemNote: (it.itemNote || "").trim() || null }));
      const patch = { items: cleanedItems, slotAllocations: finalSlotAllocations, total, pizzaCount, serviceType, name: name || "", note: note.trim() || null };
      // La commande reste marquée "forcée" tant qu'un de ses créneaux dépasse
      // la capacité (badge sur la carte + contrôle serveur), et redevient
      // normale si elle est ramenée sur un créneau avec de la place.
      patch.slotForced = overSlots.length > 0;
      if (scheduledTime !== order.scheduledTime) patch.scheduledTime = scheduledTime;
      // Sur place avec vignettes : le nom affiché et le rattachement aux tables
      // suivent les tables cochées (+ texte libre), comme à la prise de commande.
      // À emporter : plus aucune table rattachée.
      if (loyaltyDirty) patch.loyaltyCustomerId = loyaltyCustomer?.id || null;
      if (useTableChips) {
        patch.tableIds = sortedTableIds;
        patch.tableLabel = otherTableLabel.trim() || null;
        patch.name = tableDisplayLabel({ tableIds: sortedTableIds, tableLabel: otherTableLabel }, tables);
      } else if (isTakeawayNow) {
        patch.tableIds = [];
        patch.tableLabel = null;
      }
      // Une commande déjà passée le four/la Finition ("prête", "prêt à
      // servir" ou même déjà "servie") n'y repasse jamais tant que son
      // statut ne bouge pas : si le client redemande une pizza en plein
      // repas, le nouvel article ajouté ici resterait invisible de l'écran
      // Four. On rouvre donc le circuit dès qu'on ajoute du nouveau à
      // préparer sur une commande qui avait déjà dépassé cette étape.
      if (!["attente", "preparation"].includes(order.status) && kitchenPendingQty(items) > kitchenPendingQty(order.items)) {
        patch.status = "attente";
        patch.delivered = false;
      }
      if (order.aperoStatus === "served_by_kitchen") {
        // L'apéro a déjà été préparé et servi — cette commande continue
        // maintenant normalement, plus rien à retenir avant le four.
        patch.aperoStatus = "released";
      }
      if (isTakeawayNow && !wasTakeaway && order.takeawayNumber == null) {
        patch.takeawayNumber = await assignTakeawayNumber();
      } else if (!isTakeawayNow && wasTakeaway) {
        patch.takeawayNumber = null;
      }
      await updateOrder(order.id, patch);
      onClose();
    } catch (err) {
      console.error(err);
      alert(String(err?.message || "").includes("Créneau") ? err.message : "Échec de l'enregistrement des modifications.");
      setSaving(false);
    }
  }

  if (view === "add") {
    return (
      <div className="fixed inset-0 z-50 flex flex-col overflow-hidden" style={{ background: "#1a120b", color: "#f5ebdd", height: "100vh" }}>
        <OrderScreen
          activeCat={activeCat}
          setActiveCat={setActiveCat}
          categoryOrder={categoryOrder.staff}
          cart={items}
          addItem={addItem}
          onPizzaTap={setCustomizing}
          onGlaceTap={setFlavoring}
          changeQty={changeQty}
          total={total}
          itemCount={items.reduce((s, i) => s + i.qty, 0)}
          onCancel={() => setView("summary")}
          onCheckout={() => setView("summary")}
          aperoMode={false}
          ruptures={ruptures}
          orders={orders}
          dessertStock={dessertStock}
          pizzaStock={pizzaStock}
          menu={menu}
          restaurantName={name || order.name}
          serviceType={serviceType}
          topBanner={<ServiceConflictBanner message={serviceConflict} onDismiss={() => setServiceConflict(null)} />}
          staffMode
          onFinishApero={() => {}}
        />
        {customizing && (
          <PizzaCustomizeModal
            pizza={customizing}
            menu={menu}
            staffMode
            onClose={() => setCustomizing(null)}
            onConfirm={(removedItems, addedItems, itemNote) => addCustomizedPizza(customizing, removedItems, addedItems, itemNote)}
          />
        )}
        {flavoring && (
          <FlavorModal
            item={flavoring}
            ruptures={ruptures}
            onClose={() => setFlavoring(null)}
            onConfirm={(note) => {
              addItem(flavoring, note);
              setFlavoring(null);
            }}
          />
        )}
      </div>
    );
  }

  if (view === "slot") {
    const otherOrders = orders.filter((o) => o.id !== order.id);
    const slotOptions = restrictSlotsForCart(slots, items)
      .map((s) => ({ ...s, remaining: remainingForSlot(otherOrders, s, slots) }))
      .sort((a, b) => (parseMinutes(a.label) ?? 0) - (parseMinutes(b.label) ?? 0));
    return (
      <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70">
        <div className="pizza-modal w-full md:max-w-2xl md:rounded-3xl overflow-hidden flex flex-col" style={{ background: "#1a120b", color: "#f5ebdd", height: "min(85vh, 680px)" }}>
          <div className="flex items-center justify-between px-6 py-4 border-b border-[#3a2b1f]">
            <span className="display-font text-2xl font-bold">Changer de créneau</span>
            <button onClick={() => setView("summary")} className="tap-scale w-9 h-9 rounded-full bg-[#241811] text-[#c9b8a4] font-bold">
              ✕
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-5 grid grid-cols-3 gap-3 content-start">
            {slotOptions.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setSelectedSlot({ id: s.id, label: s.label });
                  setSlotManuallyChanged(true);
                  setView("summary");
                }}
                className="tap-scale rounded-2xl py-5 border-2 flex flex-col items-center"
                style={selectedSlot?.id === s.id ? { borderColor: "#C0392B", background: "#2c1c14" } : { borderColor: "#3a2b1f", background: "#211712" }}
              >
                <span className="display-font text-2xl font-bold">{s.label}</span>
                {s.remaining < pizzaCount ? (
                  <span className="text-xs mt-1 font-bold" style={{ color: "#ff6b6b" }}>
                    ⚠️ Plein — forçable
                  </span>
                ) : (
                  <span className="text-[#a88f78] text-xs mt-1">{s.remaining} place{s.remaining > 1 ? "s" : ""} dispo</span>
                )}
              </button>
            ))}
            {slotOptions.length === 0 && <p className="text-[#8a7561] col-span-3">Aucun créneau ouvert.</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70">
      <div className="pizza-modal w-full md:max-w-2xl md:rounded-3xl overflow-hidden flex flex-col" style={{ background: "#1a120b", color: "#f5ebdd", height: "min(90vh, 720px)" }}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#3a2b1f] gap-2 flex-wrap">
          <span className="display-font text-2xl font-bold flex items-center gap-2 flex-wrap">
            Modifier « {name || order.name} »
            {isOrderPaid(order) && order.status !== "servie" && (
              <span
                className="text-xs font-bold rounded-full px-3 py-1"
                style={{ background: "#204a3a", color: "#a8e8c8" }}
                title="Déjà réglée — ne pas encaisser une deuxième fois"
              >
                💰 Déjà payée
              </span>
            )}
          </span>
          <button onClick={onClose} className="tap-scale w-9 h-9 rounded-full bg-[#241811] text-[#c9b8a4] font-bold">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="mb-6">
            <div className="text-xs text-[#a88f78] uppercase font-bold mb-2">Type de commande</div>
            <div className="flex flex-wrap gap-2 mb-4">
              {availableServiceOptions.map((o) => {
                const isSelected = serviceType === o.value;
                return (
                  <button
                    key={o.value}
                    onClick={() => setServiceType(o.value)}
                    className="tap-scale flex-1 min-w-[140px] rounded-xl py-3 px-2 font-bold border-2 text-center text-sm"
                    style={isSelected ? { background: "#C0392B", borderColor: "#C0392B", color: "#fff5ea" } : { background: "#211712", borderColor: "#3a2b1f", color: "#a88f78" }}
                  >
                    {isSelected && "✓ "}
                    {o.value}
                  </button>
                );
              })}
            </div>
            <div className="text-xs text-[#a88f78] uppercase font-bold mb-2">
              {!isTakeawayLike(serviceType) ? "Numéro de table" : "Nom du client"}
            </div>
            {useTableChips ? (
              <>
                <div className="flex flex-wrap gap-2 mb-3">
                  {pickableTables.map((t) => {
                    const on = selectedTableIds.includes(t.id);
                    const taken = !on && !!takenByOtherOrder(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleTableId(t.id)}
                        title={taken ? "Déjà prise par une autre commande en cours" : undefined}
                        className="tap-scale rounded-full px-4 py-2 font-bold border-2 text-sm"
                        style={
                          on
                            ? { background: "#C0392B", borderColor: "#C0392B", color: "#fff5ea" }
                            : { borderColor: "#3a2b1f", color: taken ? "#6f5d4c" : "#c9b8a4", opacity: taken ? 0.6 : 1 }
                        }
                      >
                        {on ? "✓ " : ""}
                        {tableDisplayName(t)}
                        {taken ? " · occupée" : ""}
                      </button>
                    );
                  })}
                </div>
                <div className="text-xs text-[#a88f78] uppercase font-bold mb-2">Autre / texte libre</div>
                <input
                  value={otherTableLabel}
                  onChange={(e) => setOtherTableLabel(e.target.value)}
                  placeholder="Ex. Terrasse 3, table d'appoint…"
                  className="w-full rounded-xl px-4 py-3 outline-none"
                  style={inputStyle}
                />
              </>
            ) : (
              <>
                <div className="flex gap-2">
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={!isTakeawayLike(serviceType) ? "Ex. 12" : "Ex. Julie"}
                    className="flex-1 min-w-0 rounded-xl px-4 py-3 outline-none"
                    style={inputStyle}
                  />
                  {isTakeawayLike(serviceType) && (
                    <LoyaltyLookupButton
                      initialTerm={name === "Commande équipe" ? "" : name}
                      onSelect={(c) => {
                        setLoyaltyCustomer(c);
                        setLoyaltyDirty(true);
                        if (!(name || "").trim() || name === "Commande équipe") setName(c.nom || name);
                      }}
                    />
                  )}
                </div>
                {isTakeawayLike(serviceType) && (
                  <LoyaltyLinkedChip
                    customer={loyaltyCustomer}
                    onClear={() => {
                      setLoyaltyCustomer(null);
                      setLoyaltyDirty(true);
                    }}
                  />
                )}
              </>
            )}
            {!isTakeawayLike(serviceType) && (
              <>
                <div className="text-xs text-[#a88f78] uppercase font-bold mb-2 mt-4">⭐ Compte fidélité</div>
                <div className="flex gap-2 items-center">
                  <LoyaltyLookupButton
                    onSelect={(c) => {
                      setLoyaltyCustomer(c);
                      setLoyaltyDirty(true);
                    }}
                  />
                  {!loyaltyCustomer && <span className="text-sm text-[#8a7561]">Rechercher le compte du client</span>}
                </div>
                <LoyaltyLinkedChip
                  customer={loyaltyCustomer}
                  onClear={() => {
                    setLoyaltyCustomer(null);
                    setLoyaltyDirty(true);
                  }}
                />
              </>
            )}
            <div className="text-xs uppercase font-bold mb-2 mt-4" style={{ color: "#ff5fa8" }}>
              📝 Note pour l'équipe
            </div>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ex. Allergie noix, client pressé, anniversaire…"
              rows={2}
              className="w-full rounded-xl px-4 py-3 outline-none resize-none"
              style={inputStyle}
            />
          </div>

          <div className="flex flex-col gap-3 mb-5">
            {items.map((i, idx) => (
              <div
                key={i.id + "-" + (i.note || "") + "-" + (i.modifiers || []).map((m) => m.name).join(",") + "-" + (i.served ? "servi" : "pending") + "-" + idx}
                className="flex flex-col gap-2 rounded-xl border px-4 py-3"
                style={i.served ? { borderColor: "#204a3a", background: "#1a2620" } : { borderColor: "#3a2b1f", background: "#211712" }}
              >
                <div className="flex items-center justify-between">
                <div>
                  <div className="font-bold flex items-center gap-2">
                    {i.name}
                    {i.served && (
                      <span className="text-xs font-bold rounded-full px-2 py-0.5" style={{ background: "#204a3a", color: "#a8e8c8" }}>
                        ✅ Servi
                      </span>
                    )}
                  </div>
                  {i.note && (
                    <div className="text-xs text-[#E8B23D] pl-3">
                      ↳ {noteIcon(i.name, i.note)} {i.note}
                    </div>
                  )}
                  {(i.modifiers || []).map((m, mi) => {
                    const isRemoved = m.name.startsWith("Sans ");
                    const label = isRemoved ? m.name.slice(5) : m.name.replace(/^Supplément /, "");
                    return (
                      <div key={mi} className="text-xs pl-3 flex items-center gap-1.5">
                        <span className="font-bold" style={{ color: isRemoved ? "#e88a8a" : "#a8e8c8" }}>
                          {isRemoved ? "−" : "+"}
                        </span>
                        <span className="text-[#a88f78]">
                          {label}
                          {m.price > 0 ? ` (+${eur(m.price)})` : ""}
                        </span>
                      </div>
                    );
                  })}
                  <div className="text-[#a88f78] text-sm mt-1">{eur(lineUnitPrice(i))} / unité</div>
                </div>
                {i.served ? (
                  <div className="flex items-center gap-3">
                    <span className="text-center font-bold text-[#a88f78]">×{i.qty}</span>
                    <button onClick={() => reorderItem(i)} className="tap-scale text-xs font-bold rounded-full px-3 py-2 border-2 border-[#3a2b1f]">
                      +1
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <button onClick={() => changeQty(i.id, i.note, i.modifiers, -1, i.itemNote)} className="tap-scale w-9 h-9 rounded-full bg-[#3a2b1f] text-xl font-bold">
                      −
                    </button>
                    <span className="w-6 text-center font-bold">{i.qty}</span>
                    <button onClick={() => changeQty(i.id, i.note, i.modifiers, 1, i.itemNote)} className="tap-scale w-9 h-9 rounded-full bg-[#3a2b1f] text-xl font-bold">
                      +
                    </button>
                  </div>
                )}
                </div>
                {i.served
                  ? i.itemNote && (
                      <div className="text-xs font-bold" style={{ color: "#ff5fa8" }}>↳ 📝 {i.itemNote}</div>
                    )
                  : (
                    <input
                      value={i.itemNote || ""}
                      onChange={(e) => updateItemNote(idx, e.target.value)}
                      placeholder="📝 Note pour ce produit (ex. bien cuite, sans oignon)…"
                      className="w-full rounded-lg px-3 py-2 text-sm outline-none"
                      style={{ background: "#1a120b", border: "1px solid #3a2b1f", color: "#ff5fa8" }}
                    />
                  )}
              </div>
            ))}
            {items.length === 0 && <p className="text-[#8a7561]">Plus aucun article — ajoutes-en, ou annule cette commande depuis Caisse.</p>}
          </div>

          <button onClick={() => setView("add")} className="tap-scale w-full rounded-xl py-4 font-bold border-2 border-[#3a2b1f] mb-6">
            + Ajouter un article
          </button>

          {pizzaCount > 0 && serviceType === TAKEAWAY_SERVICE_TYPE && (
            <div className="mb-6">
              <div className="text-xs text-[#a88f78] uppercase font-bold mb-2">Créneau</div>
              <div className="flex items-center justify-between rounded-xl border border-[#3a2b1f] bg-[#211712] px-4 py-3">
                <span className="font-bold">
                  {selectedSlot
                    ? `🕐 ${selectedSlot.label}`
                    : order.slotAllocations && order.slotAllocations.length > 0
                    ? `🕐 ${formatSlotAllocations(order.slotAllocations)}`
                    : order.scheduledTime
                    ? `🕐 ${order.scheduledTime}`
                    : "Aucun créneau"}
                </span>
                <button onClick={() => setView("slot")} className="tap-scale text-xs font-bold rounded-full px-4 py-2 border-2 border-[#3a2b1f]">
                  Changer
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between mb-2">
            <span className="text-xl font-bold">Total</span>
            <span className="display-font text-3xl font-bold text-[#E8B23D]">{eur(total)}</span>
          </div>
        </div>

        <div className="px-6 py-5 border-t border-[#3a2b1f]">
          <button onClick={() => save()} disabled={saving} className="tap-scale w-full rounded-full py-5 text-xl font-bold disabled:opacity-40" style={{ background: "#C0392B", color: "#fff5ea" }}>
            {saving ? "Enregistrement…" : "Enregistrer les modifications"}
          </button>
        </div>
      </div>

      {forceWarning && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 px-6">
          <div className="w-full md:max-w-md rounded-3xl overflow-hidden" style={{ background: "#1a120b", color: "#f5ebdd" }}>
            <div className="px-6 py-6 text-center">
              <span className="text-5xl mb-4 block">⚠️</span>
              <p className="font-bold text-lg mb-2">
                {forceWarning.length > 1 ? "Créneaux" : "Créneau"} {forceWarning.join(", ")} théoriquement plein{forceWarning.length > 1 ? "s" : ""}
              </p>
              <p className="text-[#c9b8a4] text-sm mb-6">
                Confirme que le pizzaiolo est d'accord pour forcer {forceWarning.length > 1 ? "ces créneaux" : "ce créneau"} à {pizzaCount} pizza{pizzaCount > 1 ? "s" : ""}.
              </p>
              <div className="flex flex-col gap-3">
                <button
                  onClick={() => {
                    setForceWarning(null);
                    save(true);
                  }}
                  className="tap-scale rounded-full py-4 text-lg font-bold"
                  style={{ background: "#C0392B", color: "#fff5ea" }}
                >
                  Forcer quand même
                </button>
                <button onClick={() => setForceWarning(null)} className="tap-scale rounded-full py-4 text-lg font-bold border-2 border-[#3a2b1f] text-[#c9b8a4]">
                  Annuler
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
