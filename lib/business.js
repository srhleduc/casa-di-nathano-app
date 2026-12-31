// Logique métier pure — portée telle quelle depuis borne-casa-di-nathano.jsx.
// Aucune dépendance au stockage : ces fonctions manipulent des objets déjà
// chargés en mémoire (orders, slots, dessertStock...) au format camelCase
// utilisé dans toute l'UI. La conversion vers/depuis les colonnes snake_case
// de Postgres se fait dans lib/data/*.js, pas ici.

import { DESSERT_TAKEAWAY_FALLBACK_NOTE, PANUZZO_CUTOFF_HOUR } from "./menu";
import { toMin, mondayOf } from "./reservation/services";

// Ancien type de service (tables réservées à l'avance, capacité retirée
// manuellement des créneaux) — retiré du choix à la prise de commande, les
// commandes "sur place" réservent maintenant automatiquement leur créneau.
// Conservé uniquement pour l'affichage des commandes historiques.
export const RESERVED_SERVICE_TYPE = "🍽️ Sur place déjà réservé";

// Utilisé pour masquer les produits "sur place uniquement" (glaces, Paris
// Palerme...) de la borne/équipe quand ce type de service est sélectionné.
export const TAKEAWAY_SERVICE_TYPE = "🥡 À emporter";

// Client de passage pressé : la prise de commande serveuses uniquement.
// Aucun créneau réservé (la pizza part dès que le four a une minute), donc
// aucun décompte sur les créneaux du jour — juste sur le stock de pâtons.
export const IMMEDIATE_TAKEAWAY_SERVICE_TYPE = "🥡 À emporter tout de suite";

export function isTakeawayLike(serviceType) {
  return serviceType === TAKEAWAY_SERVICE_TYPE || serviceType === IMMEDIATE_TAKEAWAY_SERVICE_TYPE;
}

// Catégories qui passent par le four et consomment donc la capacité des
// créneaux — pas seulement "pizza" : le panuzzo aussi (voir KitchenBoard.jsx,
// qui les traite déjà dans la même file de cuisson). Historiquement seul
// "pizza" était compté ici (nommage "pizzaCount" resté tel quel partout où il
// est utilisé), ce qui laissait une commande composée uniquement de panuzzo
// sauter entièrement l'étape créneau — aucun contrôle de capacité four pour
// ces commandes. Centralisé ici pour ne plus jamais dupliquer ce filtre.
export const OVEN_CATEGORIES = ["pizza", "panuzzo"];
export function countOvenItems(items) {
  return (items || []).filter((i) => OVEN_CATEGORIES.includes(i.cat)).reduce((s, i) => s + i.qty, 0);
}

// Téléphone client pour l'engagement sur les commandes en ligne — on stocke le
// numéro brut normalisé (espaces/points/tirets retirés), sans aucun
// rapprochement avec un profil existant. Validation volontairement souple :
// format français à 10 chiffres (0X…) ou international +33X…
export function normalizePhoneFr(raw) {
  return (raw || "").replace(/[\s.\-()]/g, "");
}
export function isValidPhoneFr(raw) {
  const s = normalizePhoneFr(raw);
  return /^0[1-9]\d{8}$/.test(s) || /^\+33[1-9]\d{8}$/.test(s);
}

// Forme canonique UNIQUE utilisée comme clé du programme de fidélité :
// 10 chiffres 0XXXXXXXXX (le +33.../0033... est ramené au 0 domestique).
// Renvoie null si ce n'est pas un numéro français valide — l'appelant doit
// alors refuser l'opération plutôt que de créer un client sur une clé douteuse.
// La fonction Postgres award_loyalty_points re-normalise de la même façon, car
// le click & collect arrive par la base et la caisse par le client.
export function canonicalLoyaltyPhone(raw) {
  let s = normalizePhoneFr(raw);
  if (s.startsWith("+33")) s = "0" + s.slice(3);
  else if (s.startsWith("0033")) s = "0" + s.slice(4);
  // Outre-mer : +590 (Guadeloupe), +594 (Guyane) — indicatif à 3 chiffres,
  // le numéro national reste 0 + 9 chiffres comme en métropole.
  else if (s.startsWith("+590")) s = "0" + s.slice(4);
  else if (s.startsWith("+594")) s = "0" + s.slice(4);
  return /^0[1-9]\d{8}$/.test(s) ? s : null;
}

export function serviceTypeBadgeStyle(serviceType) {
  if (serviceType === IMMEDIATE_TAKEAWAY_SERVICE_TYPE) return { background: "#5a2a0a", color: "#f0a860" };
  if (serviceType === RESERVED_SERVICE_TYPE) return { background: "#204a3a", color: "#a8e8c8" };
  if (serviceType === "🍽️ Sur place") return { background: "#2c3e50", color: "#a8c8e8" };
  return { background: "#4a2c3e", color: "#e8a8c8" };
}

export function cartSignature(id, note, modifiers) {
  const modKey = (modifiers || []).map((m) => m.name).sort().join(",");
  return `${id}|${note || ""}|${modKey}`;
}

export function lineUnitPrice(item) {
  return item.price + (item.modifiers || []).reduce((s, m) => s + m.price, 0);
}

export function withAutoFocaccia(next, item, phase, menu) {
  if (!item.name.startsWith("Planche")) return next;
  const focaccia = (menu || []).find((m) => m.name === "Focaccia");
  if (!focaccia) return next;
  const existing = next.find((i) => i.id === focaccia.id && !i.note && i.phase === phase);
  if (existing) return next.map((i) => (i === existing ? { ...i, qty: i.qty + 1 } : i));
  return [...next, { ...focaccia, qty: 1, note: null, phase }];
}

// Une ligne notée DESSERT_TAKEAWAY_FALLBACK_NOTE est un dessert sur place
// dépanné avec un contenant à emporter (voir dessertHasSeparateFormats) — son
// format réel est "à emporter" quel que soit le type de la commande, pour que
// le décompte impute la bonne case de stock.
function isTakeawayFormatItem(it, order) {
  if (it.note === DESSERT_TAKEAWAY_FALLBACK_NOTE) return true;
  return isTakeawayLike(order.serviceType);
}

export function remainingForDessertGroup(orders, dessertStock, group) {
  const made = dessertStock[group.key] || 0;
  const used = orders
    .filter((o) => !o.isTest)
    .flatMap((o) => o.items.map((it) => ({ it, o })))
    .filter(({ it }) => group.itemNames.includes(it.name))
    .filter(({ it, o }) => !group.scope || (group.scope === "takeaway") === isTakeawayFormatItem(it, o))
    .reduce((s, { it }) => s + it.qty, 0);
  return made - used;
}

// Groupe de stock à considérer pour un dessert donné, en tenant compte du
// format de service en cours (un même nom d'article peut correspondre à deux
// groupes distincts — sur place / à emporter — quand ils sont préparés dans
// des contenants différents ; sinon un seul groupe partagé, sans `scope`).
export function dessertStockGroupFor(groups, name, isTakeaway) {
  const candidates = groups.filter((g) => g.itemNames.includes(name));
  if (candidates.length <= 1) return candidates[0] || null;
  return candidates.find((g) => (g.scope === "takeaway") === isTakeaway) || null;
}

// Vrai pour un dessert qui a deux groupes de stock distincts (sur place et à
// emporter, contenants différents) — seuls ceux-là sont éligibles au
// dépannage à emporter quand le format sur place est épuisé. Faux pour un
// dessert à contenant unique (ex. Paris Palerme, un seul groupe partagé).
export function dessertHasSeparateFormats(groups, name) {
  const dineIn = dessertStockGroupFor(groups, name, false);
  const takeaway = dessertStockGroupFor(groups, name, true);
  return Boolean(dineIn && takeaway && dineIn !== takeaway);
}

// Desserts encore commandables pour un client en click & collect à emporter
// (jamais staffMode, jamais sur place — pas de logique de dépannage entre
// formats ici, voir OrderScreen.dessertAvailability pour ce cas côté équipe).
// Utilisé par le popup "un petit dessert ?" proposé à la validation de la
// commande (voir DessertUpsellModal) et par TakeawayOrder pour savoir s'il y
// a quelque chose à proposer avant de l'afficher. `requiredOptionsUnavailable`
// est injecté par l'appelant (dépend de useOptionGroups, un hook React).
export function availableTakeawayDesserts(menu, groups, { ruptures, dessertStock, orders, activeServiceGroups, requiredOptionsUnavailable }) {
  return (menu || []).filter((m) => {
    if (m.cat !== "dessert") return false;
    if (m.staffOnly || m.dineInOnly) return false;
    if (m.serviceRestriction && activeServiceGroups && !activeServiceGroups.has(m.serviceRestriction)) return false;
    if ((ruptures || []).includes(m.id)) return false;
    if (requiredOptionsUnavailable && requiredOptionsUnavailable(m)) return false;
    const group = dessertStockGroupFor(groups, m.name, true);
    if (group && !group.unlimited && remainingForDessertGroup(orders || [], dessertStock || {}, group) <= 0) return false;
    return true;
  });
}

// Décompte de pâtons du soir — total non configuré (0) = pas de limite.
// Compte toutes les pizzas des commandes actives du jour, quel que soit leur
// statut (une pizza déjà servie a quand même consommé un pâton). Les commandes
// du mode test n'entament jamais le vrai stock.
export function remainingPizzaStock(orders, pizzaStock) {
  const total = (pizzaStock && pizzaStock.total) || 0;
  if (total <= 0) return Infinity;
  const used = orders
    .filter((o) => isOrderActiveToday(o) && !o.isTest)
    .reduce((s, o) => s + (o.pizzaCount || 0), 0);
  return total - ((pizzaStock && pizzaStock.safetyMargin) || 0) - used;
}

export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function dateStrFromTimestamp(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function isOrderFromPastAndStale(order) {
  const isFromToday = dateStrFromTimestamp(order.createdAt) === todayStr();
  return !isFromToday && !isOrderScheduledLater(order);
}
export function isOrderActiveToday(order) {
  return !order.scheduledFor || order.scheduledFor === todayStr();
}
export function isOrderScheduledLater(order) {
  return !!order.scheduledFor && order.scheduledFor !== todayStr();
}
// Une commande payée d'avance (bouton "Payée, non servie" en Caisse) garde
// son statut habituel tant qu'elle n'est pas terminée — seul `paid` change,
// pour ne pas la faire disparaître à tort des écrans équipe. Une commande
// passée directement en status "servie" (le cas normal, paiement à la fin)
// est donc payée elle aussi, même si `paid` n'a jamais été mis à jour
// explicitement pour elle.
export function isOrderPaid(order) {
  return !!order.paid || order.status === "servie";
}
// Un ajout client via /sat n'est "vu" que quand la serveuse a pointé la
// pastille commande (satAdditionAt) ET chaque ligne concernée (it.satNew).
// Tant qu'il reste quelque chose de non pointé, la commande est signalée —
// sur l'écran Service comme sur le plan des Réservations.
export function hasUnseenSatAddition(order) {
  return Boolean(order?.satAdditionAt) || (order?.items || []).some((it) => it.satNew);
}
export function formatFrenchDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
}

export function parseMinutes(label) {
  const m = String(label).match(/(\d{1,2})[:h](\d{2})/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

// Grille standard des créneaux (mêmes horaires que la génération automatique
// nocturne, voir supabase/schema.sql) — utilisée là où on a besoin de
// proposer un horaire sans dépendre des vrais créneaux du jour (ex. une
// commande programmée pour un autre jour, où les créneaux réels n'existent pas encore).
function labelRange(start, end, step) {
  const labels = [];
  for (let t = parseMinutes(start); t <= parseMinutes(end); t += step) {
    labels.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
  }
  return labels;
}
export const MIDI_SLOT_LABELS = labelRange("12:00", "15:00", 10);
export const SOIR_SLOT_LABELS = labelRange("18:00", "24:00", 10);

// Classe un créneau ("13:20") en "midi"/"soir" selon la même coupure que le
// reste de l'app (PANUZZO_CUTOFF_HOUR, menu_items.serviceRestriction) — sert à
// filtrer les créneaux proposés quand le panier contient un produit restreint
// à un seul service.
export function slotServiceGroup(label) {
  const mins = parseMinutes(label);
  if (mins === null) return null;
  return mins < PANUZZO_CUTOFF_HOUR * 60 ? "midi" : "soir";
}

// Restriction de service ("midi"/"soir") imposée par le panier — null si
// aucun article n'en porte. Un panier ne peut jamais mélanger midi et soir
// (voir conflictingCartItem), donc le premier article restreint trouvé suffit.
export function cartServiceRestriction(cart) {
  const found = (cart || []).find((i) => i.serviceRestriction);
  return found ? found.serviceRestriction : null;
}

// Créneaux compatibles avec la restriction de service du panier — aucun
// filtre si le panier n'impose rien. À appeler avant tout calcul de créneaux
// (computeSlotOptions, isSlotChoiceStillOffered...) dès qu'un panier peut
// contenir un produit "service midi/soir uniquement".
export function restrictSlotsForCart(slots, cart) {
  const restriction = cartServiceRestriction(cart);
  if (!restriction) return slots;
  return (slots || []).filter((s) => slotServiceGroup(s.label) === restriction);
}

// Un produit "service midi/soir uniquement" ne peut pas cohabiter dans le
// panier avec un produit de l'autre service (un seul créneau est réservé par
// commande, il ne peut pas satisfaire les deux). Renvoie l'article du panier
// qui bloque l'ajout, ou null si l'ajout est possible.
export function conflictingCartItem(cart, newItem) {
  if (!newItem || !newItem.serviceRestriction) return null;
  return (cart || []).find((i) => i.serviceRestriction && i.serviceRestriction !== newItem.serviceRestriction) || null;
}

export function minutesFromNow(label) {
  const mins = parseMinutes(label);
  if (mins === null) return null;
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return Math.max(0, mins - nowMinutes);
}

// Pour les recalculs automatiques (changement de capacité en cours de
// service) : une commande FORCÉE est une décision manuelle prise avec le
// pizzaiolo, qui accepte de dépasser la capacité du créneau. Elle ne doit
// donc jamais faire déplacer les autres commandes déjà réparties — on
// l'ignore dans la base de calcul. Elle reste comptée partout ailleurs
// (remainingForSlot, allUpcomingSlotsForStaff), donc le créneau s'affiche
// bien plein/dépassé et plus aucun client ne peut s'y ajouter.
function ignoringForcedOrders(orders) {
  return orders.map((o) => (o.slotForced ? { ...o, slotAllocations: [] } : o));
}

function realUsedForSlot(orders, slotId) {
  return orders
    .filter((o) => o.status !== "servie" && !o.isTest)
    .flatMap((o) => o.slotAllocations || [])
    .filter((a) => a.slotId === slotId)
    .reduce((s, a) => s + a.qty, 0);
}

// Répartit `needed` unités à rebours depuis `targetLabel`, qui reste le
// dernier créneau de la série (comme buildPlans le ferait en partant du plus
// tôt, mais ancré sur un horaire précis plutôt que sur "le plus proche
// disponible") : on remplit la capacité encore libre — au sens des seules
// VRAIES réservations de `orders`, voir withVirtualScheduledAllocations pour
// tenir compte aussi des autres commandes programmées — de chaque créneau
// précédent jusqu'à couvrir tout le besoin. Reste interne : n'importe quel
// appelant externe doit passer par backwardFillPlanWithScheduled ci-dessous.
function backwardFillPlan(orders, allSlots, targetLabel, needed) {
  if (needed <= 0 || !allSlots || allSlots.length === 0) return [];
  // On ne recule jamais d'un service à l'autre : une commande visée à 18:00
  // ne doit pas voir ses pizzas repoussées sur 14:00 (service du midi) sous
  // prétexte que c'est le créneau précédent dans la liste. Si le service
  // visé n'a pas assez de place, le reliquat déborde sur le créneau visé
  // (voir plus bas), pas sur l'autre service.
  const targetGroup = slotServiceGroup(targetLabel);
  const sortedSlots = [...allSlots]
    .filter((s) => parseMinutes(s.label) !== null && slotServiceGroup(s.label) === targetGroup)
    .sort((a, b) => parseMinutes(a.label) - parseMinutes(b.label));
  const targetIdx = sortedSlots.findIndex((s) => s.label === targetLabel);
  if (targetIdx === -1) return [];
  const plan = [];
  let left = needed;
  for (let idx = targetIdx; idx >= 0 && left > 0; idx--) {
    const slot = sortedSlots[idx];
    const remaining = slot.capacity - realUsedForSlot(orders, slot.id);
    if (remaining <= 0) continue;
    const take = Math.min(remaining, left);
    plan.push({ slotId: slot.id, label: slot.label, qty: take });
    left -= take;
  }
  // Si la capacité cumulée jusqu'au début du service ne suffit toujours pas,
  // le reliquat déborde sur le créneau visé lui-même plutôt que de rester
  // sans répartition — le client vient à cette heure-là de toute façon, le
  // four devra suivre. Sans ce débordement, l'appelant (voir le garde
  // "total !== pizzaCount" dans TeamSpace) refuse d'écrire un plan partiel et
  // la commande reste affichée avec son seul horaire brut, sans qu'aucune
  // répartition ni alerte ne signale le manque de place à l'équipe.
  if (left > 0) {
    const target = sortedSlots[targetIdx];
    const existing = plan.find((p) => p.slotId === target.id);
    if (existing) existing.qty += left;
    else plan.push({ slotId: target.id, label: target.label, qty: left });
  }
  return plan.sort((a, b) => (parseMinutes(a.label) ?? 0) - (parseMinutes(b.label) ?? 0));
}

// Une commande programmée la veille (ou plus tôt) pour un créneau précis n'a
// jamais réservé de vraies places : les créneaux du jour visé n'existaient
// pas encore à sa création (voir ScheduledOrderFlow, qui se contente de
// retenir l'horaire souhaité). Dès que son jour arrive, on lui reconstitue —
// pour chacune, dans l'ordre où elles ont été passées — la répartition
// qu'elle aurait obtenue en visant ce créneau aujourd'hui. Chaque résultat
// compte comme réel pour la suivante (premier arrivé, premier servi).
function virtualScheduledAllocations(orders, allSlots) {
  const active = orders.filter((o) => o.status !== "servie" && !o.isTest);
  const scheduledPending = active
    .filter((o) => (!o.slotAllocations || o.slotAllocations.length === 0) && o.scheduledTime && isOrderActiveToday(o) && o.pizzaCount > 0)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (scheduledPending.length === 0) return [];

  const virtual = [];
  let ordersSoFar = orders;
  for (const o of scheduledPending) {
    const plan = backwardFillPlan(ordersSoFar, allSlots, o.scheduledTime, o.pizzaCount);
    if (plan.length === 0) continue;
    plan.forEach((p) => virtual.push({ orderId: o.id, ...p }));
    ordersSoFar = ordersSoFar.concat([{ id: `__virtual_${o.id}__`, status: "attente", isTest: false, slotAllocations: plan }]);
  }
  return virtual;
}

// `orders`, avec toute commande programmée en attente de créneau réel dotée
// temporairement de sa répartition virtuelle — pour qu'un calcul de capacité
// (nouvelle réservation, ré-édition d'une AUTRE commande programmée) en
// tienne compte sans avoir à connaître ce détail.
function withVirtualScheduledAllocations(orders, allSlots) {
  const virtual = virtualScheduledAllocations(orders, allSlots);
  if (virtual.length === 0) return orders;
  const byOrder = new Map();
  for (const v of virtual) {
    if (!byOrder.has(v.orderId)) byOrder.set(v.orderId, []);
    byOrder.get(v.orderId).push({ slotId: v.slotId, label: v.label, qty: v.qty });
  }
  return orders.map((o) => (byOrder.has(o.id) ? { ...o, slotAllocations: byOrder.get(o.id) } : o));
}

// Regroupe virtualScheduledAllocations par commande, au format `slotAllocations`
// standard — utilisé pour persister pour de bon la répartition d'une commande
// programmée dès qu'un écran équipe la recalcule (voir TeamSpace), afin
// qu'elle s'affiche partout comme n'importe quelle grosse commande répartie
// sur plusieurs créneaux, au lieu de rester affichée sur son seul horaire visé.
export function computeScheduledOrderSlotAllocations(orders, allSlots) {
  const byOrder = new Map();
  for (const v of virtualScheduledAllocations(orders, allSlots)) {
    if (!byOrder.has(v.orderId)) byOrder.set(v.orderId, []);
    byOrder.get(v.orderId).push({ slotId: v.slotId, label: v.label, qty: v.qty });
  }
  return Array.from(byOrder, ([orderId, slotAllocations]) => ({ orderId, slotAllocations }));
}

// Recalcule la répartition de toute commande programmée active aujourd'hui
// et PAS ENCORE ENFOURNÉE (status "attente") — qu'elle ait déjà une
// répartition enregistrée ou non — pour que tout changement de capacité
// d'un créneau (le pizzaiolo qui ajuste "Créneaux du jour" en cours de
// service) s'y répercute automatiquement. Une commande déjà envoyée au four
// n'est jamais recalculée : la répartition, une fois la cuisson lancée,
// reflète une réalité physique qu'aucun ajustement logiciel ne doit
// bousculer. Ne renvoie que les commandes dont le résultat frais diffère
// réellement de ce qui est déjà enregistré, pour éviter des écritures
// inutiles à chaque rendu.
export function recomputeScheduledOrderSlotAllocations(orders, allSlots) {
  const eligible = orders
    .filter((o) => o.status === "attente" && !o.isTest && o.scheduledTime && isOrderActiveToday(o) && o.pizzaCount > 0)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (eligible.length === 0) return [];

  const eligibleIds = new Set(eligible.map((o) => o.id));
  // Les commandes concernées repartent sans réservation dans la base de
  // calcul, pour être réattribuées une à une ci-dessous ; les autres
  // gardent leurs vraies réservations telles quelles.
  let baseline = ignoringForcedOrders(orders.map((o) => (eligibleIds.has(o.id) ? { ...o, slotAllocations: [] } : o)));

  const results = [];
  for (const o of eligible) {
    const otherOrders = baseline.filter((x) => x.id !== o.id);
    const plan = backwardFillPlan(otherOrders, allSlots, o.scheduledTime, o.pizzaCount);
    const current = o.slotAllocations || [];
    const unchanged =
      plan.length === current.length &&
      plan.every((a) => current.some((b) => b.slotId === a.slotId && b.qty === a.qty));
    if (!unchanged) results.push({ orderId: o.id, slotAllocations: plan });
    baseline = baseline.map((x) => (x.id === o.id ? { ...x, slotAllocations: plan } : x));
  }
  return results;
}

// Version publique de backwardFillPlan pour un appelant externe (ex.
// EditOrderModal, en repartant du créneau visé d'une commande programmée
// après une modification) — tient compte des autres commandes programmées en
// attente de créneau réel, en plus des vraies réservations.
export function backwardFillPlanWithScheduled(orders, allSlots, targetLabel, needed) {
  return backwardFillPlan(withVirtualScheduledAllocations(orders, allSlots), allSlots, targetLabel, needed);
}

export function remainingForSlot(orders, slot, allSlots) {
  return slot.capacity - realUsedForSlot(withVirtualScheduledAllocations(orders, allSlots), slot.id);
}

// Recalcule la répartition de toute commande déjà réservée sur un ou
// plusieurs créneaux réels (à emporter classique, sur place) et PAS ENCORE
// ENFOURNÉE (status "attente") — pour que tout changement de capacité d'un
// créneau en cours de service (SlotsAdmin) s'y répercute automatiquement,
// exactement comme pour les commandes programmées (voir
// recomputeScheduledOrderSlotAllocations ci-dessus). L'ancre est le DERNIER
// créneau de la série : c'est le seul horaire montré au client (voir
// deriveSlotDisplayOptions / SlotScreen), donc l'heure à laquelle il vient
// chercher sa commande — elle ne doit jamais être repoussée. Si la capacité
// d'un créneau baisse en cours de service, la série se répartit donc vers
// l'ARRIÈRE (créneaux précédents encore à venir, comme une commande
// programmée) et non vers l'avant, ce qui retarderait la commande bien
// au-delà de l'horaire promis (ex. client à 20:10 affiché 20:10→20:40).
// Les commandes forcées (slotForced) sont laissées intactes : un
// forçage est une décision manuelle avec le pizzaiolo, qu'un recalcul
// automatique ne doit pas défaire.
export function recomputeImmediateOrderSlotAllocations(orders, allSlots) {
  const eligible = orders
    .filter(
      (o) =>
        o.status === "attente" &&
        !o.isTest &&
        !o.scheduledTime &&
        !o.slotForced &&
        o.pizzaCount > 0 &&
        o.slotAllocations &&
        o.slotAllocations.length > 0 &&
        isOrderActiveToday(o)
    )
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  if (eligible.length === 0) return [];

  const eligibleIds = new Set(eligible.map((o) => o.id));
  let baseline = ignoringForcedOrders(orders.map((o) => (eligibleIds.has(o.id) ? { ...o, slotAllocations: [] } : o)));

  // Un créneau déjà passé ne peut plus recevoir de pizza : on ne remplit
  // vers l'arrière que parmi les créneaux encore à venir. Si l'horaire promis
  // lui-même est passé, la répartition existante est conservée telle quelle.
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const upcomingSlots = (allSlots || []).filter((s) => {
    const m = parseMinutes(s.label);
    return m !== null && m >= nowMinutes;
  });

  const results = [];
  for (const o of eligible) {
    const otherOrders = baseline.filter((x) => x.id !== o.id);
    const anchorLabel = [...o.slotAllocations].sort((a, b) => (parseMinutes(b.label) ?? 0) - (parseMinutes(a.label) ?? 0))[0].label;
    const plan = backwardFillPlan(otherOrders, upcomingSlots, anchorLabel, o.pizzaCount);
    const finalPlan = plan.length > 0 ? plan : o.slotAllocations;
    const current = o.slotAllocations;
    const unchanged =
      finalPlan.length === current.length && finalPlan.every((a) => current.some((b) => b.slotId === a.slotId && b.qty === a.qty));
    if (!unchanged) results.push({ orderId: o.id, slotAllocations: finalPlan });
    baseline = baseline.map((x) => (x.id === o.id ? { ...x, slotAllocations: finalPlan } : x));
  }
  return results;
}

// Découpe automatique sur des créneaux qui se suivent strictement — jamais de
// créneau sauté. Retourne TOUTES les combinaisons valides (une par point de
// départ possible), pas juste la première — pour permettre au client de
// choisir une répartition plus tardive, comme pour les créneaux simples.
// `marginMinutes` écarte les créneaux trop proches (voir computeSlotOptions).
export function buildPlans(orders, slots, needed, marginMinutes = 0) {
  if (needed === 0) return [];
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const upcoming = slots
    .map((s) => ({ ...s, mins: parseMinutes(s.label), remaining: remainingForSlot(orders, s, slots) }))
    .filter((s) => s.mins !== null && s.mins >= nowMinutes + marginMinutes)
    .sort((a, b) => a.mins - b.mins);

  const plans = [];
  for (let start = 0; start < upcoming.length; start++) {
    if (upcoming[start].remaining <= 0) continue; // ne peut pas démarrer sur un créneau plein
    let left = needed;
    const candidate = [];
    let idx = start;
    while (left > 0 && idx < upcoming.length) {
      const slot = upcoming[idx];
      if (slot.remaining <= 0) { candidate.length = 0; break; } // créneau plein au milieu → chaîne cassée, on abandonne ce départ
      const take = Math.min(slot.remaining, left);
      candidate.push({ slotId: slot.id, label: slot.label, qty: take });
      left -= take;
      idx++;
    }
    if (left === 0 && candidate.length > 0) plans.push(candidate);
  }
  return plans;
}

// Résumé lisible des horaires d'ouverture click & collect d'un jour donné
// (ligne takeaway_hours), ex. "Midi 12:00-14:00 · Soir 18:00-21:30", "Soir
// 18:00-21:30" (un seul service actif ce jour-là), ou null si fermé ce
// jour-là (les deux fenêtres vides). Sert à la fois au bandeau "aujourd'hui"
// (WelcomeScreen) et à la liste hebdomadaire de l'écran "fermé aujourd'hui"
// (voir TakeawayOrder.jsx).
export function describeTakeawayHoursToday(hoursToday) {
  if (!hoursToday) return null;
  const parts = [];
  if (hoursToday.midiOpen && hoursToday.midiClose) parts.push(`Midi ${hoursToday.midiOpen}-${hoursToday.midiClose}`);
  if (hoursToday.soirOpen && hoursToday.soirClose) parts.push(`Soir ${hoursToday.soirOpen}-${hoursToday.soirClose}`);
  return parts.length ? parts.join(" · ") : null;
}

// Libellés des 7 jours de la semaine (0=dimanche…6=samedi), dans l'ordre
// d'affichage français (lundi → dimanche).
export const WEEKDAY_LABELS_FR = [
  { weekday: 1, label: "Lundi" },
  { weekday: 2, label: "Mardi" },
  { weekday: 3, label: "Mercredi" },
  { weekday: 4, label: "Jeudi" },
  { weekday: 5, label: "Vendredi" },
  { weekday: 6, label: "Samedi" },
  { weekday: 0, label: "Dimanche" },
];

// Fermeture globale ("toute la pizzeria", service_exceptions.serviceNumber
// null) active pour une date — priorité à l'exception la plus étroite,
// 'off' gagnant sur 'on' en cas d'égalité. Même règle de résolution que
// servicesForDate (lib/reservation/services.js), restreinte aux exceptions
// globales — utilisée pour le bandeau "fermé aujourd'hui" du click & collect
// (voir TakeawayOrder.jsx) et dupliquée (pas d'import inter-runtime possible)
// dans supabase/functions/generate-daily-slots pour la génération des créneaux.
export function isClosedByGlobalException(dateStr, exceptions) {
  const covering = (exceptions || []).filter((e) => e.serviceNumber == null && e.dateStart <= dateStr && dateStr <= e.dateEnd);
  const spanDays = (e) => (new Date(e.dateEnd) - new Date(e.dateStart)) / 86400000;
  const sorted = covering.sort((a, b) => spanDays(a) - spanDays(b) || (a.mode === "off" ? -1 : 1) - (b.mode === "off" ? -1 : 1));
  return sorted[0]?.mode === "off";
}

// Vrai si le click & collect n'a aucune fenêtre d'ouverture aujourd'hui —
// ni horaire midi/soir configuré (takeawayHours du jour de semaine), ni
// fermeture exceptionnelle. Sert à avertir le client AVANT qu'il ne compose
// sa commande (voir TakeawayOrder.jsx), plutôt que de le laisser découvrir
// l'absence de créneau seulement au moment de valider.
export function isTakeawayClosedToday(dateStr, hoursToday, exceptions) {
  if (isClosedByGlobalException(dateStr, exceptions)) return true;
  return !hoursToday || (!hoursToday.midiOpen && !hoursToday.soirOpen);
}

// ----------------------------------------------------------- précommandes --
// Un client peut commander pour un AUTRE jour que aujourd'hui (voir
// supabase/migrations_manual/precommandes.sql, qui revalide tout côté base).
// Horizon : demain → PREORDER_HORIZON_DAYS jours plus tard (même valeur en SQL).
export const PREORDER_HORIZON_DAYS = 14;

function dateToStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Jours proposables pour une précommande : de demain à +PREORDER_HORIZON_DAYS,
// en écartant les jours fermés (aucune fenêtre midi/soir dans takeawayHours,
// ou fermeture globale — même règle que isTakeawayClosedToday). Chaque entrée :
// { date: "YYYY-MM-DD", hours: ligne takeaway_hours du jour de semaine }.
export function preorderDayOptions(todayISO, takeawayHours, exceptions, horizonDays = PREORDER_HORIZON_DAYS) {
  const [y, m, d] = todayISO.split("-").map(Number);
  const days = [];
  for (let i = 1; i <= horizonDays; i++) {
    const date = new Date(y, m - 1, d + i);
    const dateStr = dateToStr(date);
    const hours = (takeawayHours || []).find((h) => h.weekday === date.getDay());
    if (isTakeawayClosedToday(dateStr, hours, exceptions)) continue;
    days.push({ date: dateStr, hours });
  }
  return days;
}

// Heures de retrait proposées un jour donné (ligne takeaway_hours) : toutes les
// 10 minutes dans chaque fenêtre d'ouverture, ex. { midi: ["12:00", …], soir: [...] }.
// Une fenêtre fermée ce jour-là donne une liste vide.
export function preorderTimeOptions(hours, stepMinutes = 10) {
  const window = (open, close) => {
    const from = parseMinutes(open);
    const to = parseMinutes(close);
    if (from === null || to === null || to < from) return [];
    const labels = [];
    for (let t = from; t <= to; t += stepMinutes) {
      labels.push(`${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`);
    }
    return labels;
  };
  return {
    midi: hours ? window(hours.midiOpen, hours.midiClose) : [],
    soir: hours ? window(hours.soirOpen, hours.soirClose) : [],
  };
}

// Phrase lisible « samedi 20 décembre à 19:30 » pour confirmer une précommande.
export function describePreorder(preorder) {
  if (!preorder?.date || !preorder?.time) return "";
  return `${formatFrenchDate(preorder.date)} à ${preorder.time}`;
}

// Calcule les options de créneau à proposer au client :
// - s'il existe au moins un créneau seul capable d'absorber toute la commande, on les liste tous (le plus proche en premier)
// - sinon, on liste toutes les répartitions possibles sur plusieurs créneaux consécutifs (plans[])
// `marginMinutes` (à emporter uniquement, voir TAKEAWAY_SLOT_MARGIN_MINUTES)
// écarte les créneaux trop proches pour laisser au four le temps de s'organiser
// avant l'échéance — ex. 7 min : à 18h54 le créneau 19h00 n'est plus proposé,
// on passe directement à 19h10. Le sur place n'utilise jamais cette marge (le
// client est déjà à table, il reçoit le créneau en cours quoi qu'il arrive).
export function computeSlotOptions(orders, slots, needed, marginMinutes = 0) {
  if (needed === 0) return { mode: "single", options: [] };
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const upcoming = slots
    .map((s) => ({ ...s, mins: parseMinutes(s.label), remaining: remainingForSlot(orders, s, slots) }))
    .filter((s) => s.mins !== null && s.mins >= nowMinutes + marginMinutes)
    .sort((a, b) => a.mins - b.mins);

  const singleFits = upcoming.filter((s) => s.remaining >= needed);
  if (singleFits.length > 0) return { mode: "single", options: singleFits };

  const plans = buildPlans(orders, slots, needed, marginMinutes);
  if (plans.length > 0) return { mode: "split", plans };
  return { mode: "none" };
}

// Transforme un `slotChoice` (résultat de computeSlotOptions) en liste plate
// d'options affichables — un `key` stable par option permet de vérifier
// qu'un choix fait à un instant T (ex. sur SlotScreen) est toujours valable
// à un instant T+n (voir isSlotChoiceStillOffered, utilisé juste avant la
// validation finale côté client pour éviter de confirmer un créneau devenu
// trop proche ou complet entre-temps). Partagé avec SlotScreen.jsx pour ne
// jamais dupliquer cette dérivation mode "single"/"split".
export function deriveSlotDisplayOptions(slotChoice, pizzaCount) {
  const mode = slotChoice?.mode;
  // Livraison par départs groupés (voir lib/deliveryWaves.js) : une option par
  // départ, clé stable = l'heure du départ.
  if (mode === "waves") {
    return (slotChoice.options || []).map((o) => ({
      key: `wave-${o.time}`,
      label: o.time,
      remaining: o.remaining,
      full: false,
      plan: o.plan,
      wave: o.time,
    }));
  }
  if (mode === "single") {
    return (slotChoice.options || []).map((s) => ({
      key: s.id,
      label: s.label,
      remaining: s.remaining,
      full: false,
      plan: [{ slotId: s.id, label: s.label, qty: pizzaCount }],
    }));
  }
  if (mode === "split") {
    return (slotChoice.plans || []).map((p, i) => ({
      key: `plan-${i}`,
      label: p[p.length - 1].label,
      remaining: null,
      full: false,
      plan: p,
    }));
  }
  return [];
}

// Un créneau choisi par le client sur SlotScreen peut devenir invalide s'il
// reste plusieurs minutes sur cet écran avant de valider (le créneau passe
// sous la marge de sécurité, ou se remplit via d'autres commandes) : rien ne
// rafraîchit `selectedOption` tant qu'il est déjà défini. Recalcule les
// options à l'instant présent et vérifie que le choix figure toujours dedans
// — à appeler juste avant la soumission finale (voir TakeawayOrder.jsx).
export function isSlotChoiceStillOffered(orders, slots, pizzaCount, marginMinutes, selectedOption) {
  const freshChoice = computeSlotOptions(orders, slots, pizzaCount, marginMinutes);
  if (!selectedOption) return { valid: true, freshChoice };
  const freshOptions = deriveSlotDisplayOptions(freshChoice, pizzaCount);
  return { valid: freshOptions.some((o) => o.key === selectedOption.key), freshChoice };
}

// Marge appliquée aux créneaux "à emporter" (borne, lien en ligne, prise de
// commande serveuses) pour que le four ne se retrouve jamais avec des pizzas
// à sortir dans l'instant — voir computeSlotOptions.
export const TAKEAWAY_SLOT_MARGIN_MINUTES = 7;

// Vue "équipe" de tous les créneaux à venir, y compris ceux déjà pleins
// théoriquement (remaining < needed) — utilisée uniquement côté serveuses pour
// leur permettre de forcer un créneau plein avec l'accord du pizzaiolo (celui-ci
// estime parfois trop bas sa capacité en début de service). Le client final ne
// voit jamais cette liste : computeSlotOptions reste inchangée pour la borne et
// le lien à emporter.
export function allUpcomingSlotsForStaff(orders, slots, needed) {
  const now = new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return slots
    .map((s) => ({ id: s.id, label: s.label, mins: parseMinutes(s.label), remaining: remainingForSlot(orders, s, slots) }))
    .filter((s) => s.mins !== null && s.mins > nowMinutes)
    .sort((a, b) => a.mins - b.mins)
    .map(({ id, label, remaining }) => ({ id, label, remaining, full: remaining < needed }));
}

// Dérive directement le plan le plus proche d'un résultat de
// computeSlotOptions, sans passer par l'écran de choix — utilisé pour les
// commandes "sur place", réservées automatiquement sur le créneau en cours
// plutôt que choisies à la main (le client est déjà assis, inutile de lui
// communiquer un horaire).
export function earliestSlotPlan(slotChoice, needed) {
  if (!slotChoice) return null;
  if (slotChoice.mode === "single" && slotChoice.options && slotChoice.options.length > 0) {
    const s = slotChoice.options[0];
    return [{ slotId: s.id, label: s.label, qty: needed }];
  }
  if (slotChoice.mode === "split" && slotChoice.plans && slotChoice.plans.length > 0) {
    return slotChoice.plans[0];
  }
  return null;
}

export function orderSortMinutes(order) {
  if (order.slotAllocations && order.slotAllocations.length > 0) {
    const mins = order.slotAllocations.map((a) => parseMinutes(a.label)).filter((m) => m !== null);
    if (mins.length > 0) return Math.min(...mins);
  }
  if (order.scheduledTime) {
    const mins = parseMinutes(order.scheduledTime);
    if (mins !== null) return mins;
  }
  return 24 * 60 + (order.createdAt % (24 * 60 * 60000)) / 60000; // pas de créneau → tout en bas, ordre de création
}
export function sortOrdersByTime(list) {
  return [...list].sort((a, b) => orderSortMinutes(a) - orderSortMinutes(b));
}

// Tri "naturel" par numéro/nom de table — "2" avant "10" (pas l'ordre
// alphabétique brut), et les noms non numériques triés alphabétiquement.
// Utilisé pour retrouver une table au coup d'œil (bandeau Service, Caisse).
const tableNameCollator = new Intl.Collator("fr", { numeric: true, sensitivity: "base" });
export function sortByTableName(list) {
  return [...list].sort((a, b) => tableNameCollator.compare(a.name || "", b.name || ""));
}

// Catégories qui passent par le four et/ou la Finition (les boissons/desserts
// se gèrent au niveau de l'article, pas besoin de ce recalcul). Sert à décider
// si un ajout tardif sur une commande déjà avancée doit rouvrir le circuit
// cuisine — utilisé par EditOrderModal.save(), StaffOrderFlow et /sat (le
// résultat > 0 alimente p_reopen_kitchen de sat_append_items).
export const KITCHEN_PIPELINE_CATS = ["pizza", "panuzzo", "supplement", "sans", "antipasti", "salade"];
export function kitchenPendingQty(items) {
  return (items || [])
    .filter((i) => !i.served && i.phase !== "apero" && KITCHEN_PIPELINE_CATS.includes(i.cat))
    .reduce((s, i) => s + i.qty, 0);
}

// Libellé d'affichage d'une commande sur place à partir de son rattachement aux
// tables : "Table 12 + 13" si des tables enregistrées sont cochées, sinon le
// texte libre, sinon un repli neutre. Réutilise le tri naturel de sortByTableName.
// Nom affiché d'une table : le libellé libre saisi par l'équipe (ex. « T1 »,
// « E3 »), ou à défaut son code QR.
export function tableDisplayName(t) {
  if (!t) return "";
  return (t.label || "").trim() || t.number || "";
}

// Ordre de remplissage des tables pour le moteur de réservation : d'abord le
// champ priority_order (glisser-déposer de l'écran « Ordre de priorité »),
// puis, à défaut ou à égalité, le tri naturel du nom (T1 avant T9). Source de
// vérité unique partagée par TablePriorityList et les appels au solveur, pour
// que le moteur reçoive les tables déjà dans l'ordre voulu même si aucun
// priority_order n'a encore été enregistré.
const NO_PRIORITY = Number.MAX_SAFE_INTEGER;
export function fillPriorityRank(t) {
  return t && t.priorityOrder != null ? Number(t.priorityOrder) : NO_PRIORITY;
}
export function sortByFillPriority(list) {
  return [...(list || [])].sort(
    (a, b) => fillPriorityRank(a) - fillPriorityRank(b) || tableNameCollator.compare(tableDisplayName(a), tableDisplayName(b))
  );
}

// Ordre des combinaisons de tables pour le moteur : d'abord les « habituelles »
// (is_usual), puis pénalité croissante, puis une clé stable (ids triés) — le
// moteur suit cet ordre à choix équivalent, et donne toujours la priorité à une
// combinaison habituelle disponible sur une exceptionnelle.
export function sortByComboPriority(list) {
  return [...(list || [])].sort(
    (a, b) =>
      (a.isUsual === false ? 1 : 0) - (b.isUsual === false ? 1 : 0) ||
      (Number(a.penaltyScore) || 0) - (Number(b.penaltyScore) || 0) ||
      [...(a.tableIds || [])].sort().join("|").localeCompare([...(b.tableIds || [])].sort().join("|"))
  );
}

export function tableDisplayLabel({ tableIds, tableLabel } = {}, tables = []) {
  const names = (tableIds || [])
    .map((id) => tableDisplayName(tables.find((t) => t.id === id)))
    .filter(Boolean)
    .sort((a, b) => tableNameCollator.compare(a, b));
  if (names.length > 0) return names.join(" + ");
  const free = (tableLabel || "").trim();
  return free || "Commande équipe";
}

// Répartition des lignes/commandes par source de saisie (reporting SAT §7) —
// même découpage que l'archive nocturne source_stats_daily, pour la vue "en
// direct" du jour. `source` absente/null = serveuse.
export function sourceBreakdown(orders) {
  const b = { linesTotal: 0, linesServeuse: 0, linesSat: 0, linesCC: 0, ordersTotal: 0, ordersAuto: 0 };
  for (const o of orders || []) {
    b.ordersTotal += 1;
    let auto = false;
    for (const it of o.items || []) {
      b.linesTotal += 1;
      if (it.source === "sat") {
        b.linesSat += 1;
        auto = true;
      } else if (it.source === "click_and_collect") {
        b.linesCC += 1;
        auto = true;
      } else {
        b.linesServeuse += 1;
      }
    }
    if (auto) b.ordersAuto += 1;
  }
  return b;
}

// Panier moyen par mode de service et par origine — même découpage que
// l'archive nocturne sales_by_source_daily. Une commande avec au moins une
// ligne click & collect compte en click & collect, sinon SAT, sinon équipe.
export function salesBreakdown(orders) {
  const rows = new Map();
  for (const o of orders || []) {
    const items = o.items || [];
    const source = items.some((it) => it.source === "click_and_collect")
      ? "click_and_collect"
      : items.some((it) => it.source === "sat")
        ? "sat"
        : "equipe";
    const type = (o.serviceType || "").toLowerCase();
    const service = type.includes("livraison") || o.deliveryAddress ? "livraison" : type.includes("sur place") ? "sur_place" : "a_emporter";
    const key = `${o.restaurantId}|${source}|${service}`;
    const row = rows.get(key) || { restaurant_id: o.restaurantId, source, service, orders_count: 0, total_amount: 0 };
    row.orders_count += 1;
    row.total_amount += Number(o.total) || 0;
    rows.set(key, row);
  }
  return [...rows.values()];
}

// Commande sur place "ouverte" (pas encore encaissée) rattachée à l'une des
// tables visées — pour y ajouter les nouveaux articles au lieu de créer une
// commande concurrente (une seule commande active par table). Le texte libre
// ne matche que par égalité exacte (jamais de rattachement via le QR /sat).
export function findOpenDineInOrderForTables(orders, { tableIds, tableLabel } = {}) {
  const ids = tableIds || [];
  const free = (tableLabel || "").trim().toLowerCase();
  if (ids.length === 0 && !free) return null;
  return (
    (orders || []).find((o) => {
      if (isTakeawayLike(o.serviceType)) return false;
      if (o.status === "servie" || isOrderPaid(o) || !isOrderActiveToday(o)) return false;
      const oIds = o.tableIds || [];
      if (ids.length > 0 && oIds.some((x) => ids.includes(x))) return true;
      if (free && (o.tableLabel || "").trim().toLowerCase() === free) return true;
      return false;
    }) || null
  );
}

// Affichage du créneau sur les tickets/cartes équipe — "19:20" tout court
// pour le cas courant (une seule pizza sur ce créneau), "3×19:20" seulement
// quand la quantité apporte une vraie information.
export function formatSlotAllocations(slotAllocations) {
  return (slotAllocations || []).map((a) => (a.qty > 1 ? `${a.qty}×${a.label}` : a.label)).join(" + ");
}

// Regroupement des articles sur les écrans Service/Caisse — boissons
// d'abord (pour que le service à table sache quoi prendre en premier), puis
// antipasti, puis les plats (pizzas/panuzzo/salades), puis les desserts, et
// enfin les boissons chaudes (souvent commandées après le dessert).
// Retourne un tableau de groupes non vides, pour permettre d'afficher un
// séparateur visuel entre chacun (repérage rapide en plein rush).
const ITEM_DISPLAY_GROUPS = [
  ["boisson", "biere", "vin", "cocktail"],
  ["antipasti"],
  ["pizza", "panuzzo", "salade", "supplement", "sans"],
  ["dessert"],
  ["cafe"],
];
export function groupItemsForDisplay(items) {
  const list = items || [];
  const known = new Set(ITEM_DISPLAY_GROUPS.flat());
  // Dernier groupe : les articles d'une catégorie créée en Direction (ex. Noël),
  // qui ne figurent dans aucun groupe ci-dessus — sans lui ils n'apparaîtraient
  // pas du tout sur les écrans Service/Caisse.
  const groups = [...ITEM_DISPLAY_GROUPS.map((cats) => list.filter((it) => cats.includes(it.cat))), list.filter((it) => !known.has(it.cat))];
  return groups.filter((g) => g.length > 0);
}

// File du four : les commandes à emporter d'abord (les "tout de suite" tout
// devant, avant même les à emporter classiques), puis le sur place en
// dessous — chaque ligne triée par créneau, puisque les commandes sur place
// réservent maintenant elles aussi automatiquement leur créneau.
function kitchenQueuePriority(o) {
  if (o.serviceType === IMMEDIATE_TAKEAWAY_SERVICE_TYPE) return 0;
  if (o.serviceType === TAKEAWAY_SERVICE_TYPE) return 1;
  return 2;
}
export function sortKitchenQueue(list) {
  return [...list].sort((a, b) => {
    const pa = kitchenQueuePriority(a);
    const pb = kitchenQueuePriority(b);
    if (pa !== pb) return pa - pb;
    if (pa === 0) return a.createdAt - b.createdAt;
    return orderSortMinutes(a) - orderSortMinutes(b);
  });
}

// File de retrait côté Caisse : même ordre de groupes que la file du four
// ("tout de suite" d'abord), mais trié sur le DERNIER créneau de la commande.
// Le client ne peut récupérer sa commande qu'une fois sa dernière pizza sortie
// du four : une commande 3×18:20 + 18:30 + 2×18:40 est prête à 18:40, pas 18:20.
// (Le four, lui, garde le tri sur le premier créneau : sortKitchenQueue.)
export function sortPickupQueue(list) {
  return [...list].sort((a, b) => {
    const pa = kitchenQueuePriority(a);
    const pb = kitchenQueuePriority(b);
    if (pa !== pb) return pa - pb;
    if (pa === 0) return a.createdAt - b.createdAt;
    const da = orderDeadlineMinutes(a);
    const db = orderDeadlineMinutes(b);
    if (da === null && db === null) return orderSortMinutes(a) - orderSortMinutes(b);
    if (da === null) return 1;
    if (db === null) return -1;
    return da - db || orderSortMinutes(a) - orderSortMinutes(b);
  });
}

// Échéance visée par une commande côté four (dernier créneau réservé si elle
// en occupe plusieurs, sinon l'horaire programmé) — sert de référence au
// chrono du four : compte à rebours avant, retard décompté après. `null` si
// la commande ne vise aucune heure précise (ex. à emporter tout de suite).
export function orderDeadlineMinutes(order) {
  if (order.slotAllocations && order.slotAllocations.length > 0) {
    const mins = order.slotAllocations.map((a) => parseMinutes(a.label)).filter((m) => m !== null);
    if (mins.length > 0) return Math.max(...mins);
  }
  if (order.scheduledTime) {
    const mins = parseMinutes(order.scheduledTime);
    if (mins !== null) return mins;
  }
  return null;
}

// Chronomètres four/finition — affichage discret, pas d'alerte ni de couleur d'urgence.
export function formatDurationShort(ms) {
  const totalMinutes = Math.floor(ms / 60000);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h${String(m).padStart(2, "0")}`;
}
// Format chrono qui défile seconde par seconde (m:ss, ou h:mm:ss au-delà d'une heure).
export function formatStopwatch(ms) {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}
export function formatDurationPrecise(ms) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m} min ${String(s).padStart(2, "0")}s`;
}

// Minutes travaillées par salarié et par jour calendaire (heure locale), à
// partir d'une liste de pointage_entries (voir lib/data.js). Une arrivée
// encore ouverte (pas de "depart") ne compte que jusqu'à `asOf` si fourni
// (vue temps réel : le salarié est encore en poste) ; sans `asOf` (export
// paie historique), elle ne compte pas — pas d'heure devinée au-delà du
// dernier pointage connu. Renvoie une Map "staffId|YYYY-MM-DD" -> minutes.
export function computeDailyWorkedMinutes(entries, asOf) {
  const byStaffDay = new Map();
  const sorted = [...entries].sort((a, b) => new Date(a.occurredAt) - new Date(b.occurredAt));

  const openArrival = new Map(); // staffId -> Date
  const openPause = new Map(); // staffId -> Date

  function dayKey(staffId, date) {
    const d = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return `${staffId}|${d}`;
  }
  function addMinutes(staffId, date, delta) {
    const key = dayKey(staffId, date);
    byStaffDay.set(key, (byStaffDay.get(key) || 0) + delta);
  }

  for (const e of sorted) {
    const at = new Date(e.occurredAt);
    if (e.type === "arrivee") {
      openArrival.set(e.staffId, at);
    } else if (e.type === "depart") {
      const start = openArrival.get(e.staffId);
      if (start) {
        addMinutes(e.staffId, start, (at - start) / 60000);
        openArrival.delete(e.staffId);
      }
    } else if (e.type === "pause_debut") {
      openPause.set(e.staffId, at);
    } else if (e.type === "pause_fin") {
      const start = openPause.get(e.staffId);
      if (start) {
        addMinutes(e.staffId, start, -(at - start) / 60000);
        openPause.delete(e.staffId);
      }
    }
  }

  if (asOf) {
    for (const [staffId, start] of openArrival.entries()) {
      addMinutes(staffId, start, (asOf - start) / 60000);
    }
  }

  return byStaffDay;
}

// Regroupe une Map "staffId|YYYY-MM-DD" -> minutes (computeDailyWorkedMinutes)
// par semaine calendaire française (lundi → dimanche). Renvoie une Map
// "staffId|lundiDeLaSemaine" -> minutes travaillées cette semaine-là.
export function groupWorkedMinutesByWeek(dailyMinutes) {
  const byWeek = new Map();
  for (const [key, minutes] of dailyMinutes.entries()) {
    const [staffId, date] = key.split("|");
    const weekKey = `${staffId}|${mondayOf(date)}`;
    byWeek.set(weekKey, (byWeek.get(weekKey) || 0) + minutes);
  }
  return byWeek;
}

// Volume hebdomadaire prévu pour un salarié d'après son planning récurrent
// (staff_shifts) — indépendant de la semaine calendaire puisque le planning
// se répète à l'identique chaque semaine. 0 si aucun créneau défini (pas de
// base de comparaison, pas un dépassement à 0h).
export function weeklyPlannedMinutesForStaff(staffShifts, staffId) {
  return staffShifts
    .filter((s) => s.staffId === staffId)
    .reduce((sum, s) => sum + (toMin(s.endTime) - toMin(s.startTime)), 0);
}

// Fusionne les pointages bruts (immuables) avec les régularisations
// (pointage_corrections) en une liste "effective" à utiliser pour tout
// calcul d'heures — jamais pour ré-écrire les pointages en base (voir
// art. L.3171-4 : le pointage réel reste la preuve, la régularisation est
// tracée à part). Une régularisation avec `originalEntryId` remplace
// l'heure d'un pointage existant ; sans lui, elle ajoute un pointage
// manquant (ex. oubli de départ). Chaque entrée effective issue d'une
// régularisation porte `corrected: true` pour l'affichage.
//
// Si `originalEntryId` est renseigné mais que ce pointage n'est pas dans
// `entries` (ex. régularisation qui change aussi le jour, hors de la
// fenêtre chargée), on l'ignore plutôt que de l'ajouter en double —
// mieux vaut manquer une correction que compter deux fois le même
// pointage.
export function applyCorrections(entries, corrections) {
  const byId = new Map(entries.map((e) => [e.id, { ...e }]));
  const additions = [];

  for (const c of corrections) {
    if (c.originalEntryId) {
      const e = byId.get(c.originalEntryId);
      if (e) {
        e.occurredAt = c.correctedOccurredAt;
        e.corrected = true;
      }
    } else {
      additions.push({
        id: `correction:${c.id}`,
        staffId: c.staffId,
        restaurantId: c.restaurantId,
        type: c.type,
        occurredAt: c.correctedOccurredAt,
        corrected: true,
      });
    }
  }

  return [...byId.values(), ...additions];
}

// Commande contenant au moins une pizza « Parma » (hors « Regina Parma ») :
// les fiches sont surlignées en jaune fluo côté équipe.
export function hasParma(order) {
  return (order?.items || []).some(
    (it) => it.id === "pizza-parma" || String(it.name || "").trim().toLowerCase() === "parma"
  );
}

// Commande avec un « Supplément Salade » sur une pizza (ou en article seul) :
// surlignée en jaune fluo comme les Parma.
export function hasSaladeSupplement(order) {
  const isSalade = (x) => String(x?.name || "").trim().toLowerCase() === "supplément salade";
  return (order?.items || []).some((it) => isSalade(it) || (it.modifiers || []).some(isSalade));
}

// Fiche à surligner en jaune fluo côté équipe (Parma ou supplément salade).
export function isHighlightedOrder(order) {
  return hasParma(order) || hasSaladeSupplement(order);
}

export const PARMA_CARD_STYLE = { borderColor: "#E6FF00", borderWidth: "4px", background: "#2a2a00", boxShadow: "0 0 18px 2px #E6FF00" };
