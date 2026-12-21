"use client";

// Parcours de commande à emporter par lien/QR code (/commande) — volontairement
// séparé de Kiosk.jsx : ce fichier n'importe ni PinScreen ni TeamSpace, donc
// l'espace équipe n'existe tout simplement pas dans l'arbre de composants
// rendu ici, quelle que soit la manipulation d'URL tentée par un client.

import { useEffect, useMemo, useState } from "react";
import {
  cartSignature,
  lineUnitPrice,
  withAutoFocaccia,
  computeSlotOptions,
  isSlotChoiceStillOffered,
  restrictSlotsForCart,
  remainingForSlot,
  backwardFillPlanWithScheduled,
  conflictingCartItem,
  countOvenItems,
  minutesFromNow,
  normalizePhoneFr,
  isValidPhoneFr,
  availableTakeawayDesserts,
  isTakeawayClosedToday,
  describeTakeawayHoursToday,
  WEEKDAY_LABELS_FR,
  TAKEAWAY_SERVICE_TYPE,
  TAKEAWAY_SLOT_MARGIN_MINUTES,
  preorderDayOptions,
  describePreorder,
  slotServiceGroup,
  todayStr,
} from "@/lib/business";
import { DESSERT_STOCK_GROUPS, optionRuptureKey, eur } from "@/lib/menu";
import { CGV_TEXT, CGV_VERSION, CGV_DELIVERY_TEXT, CGV_DELIVERY_VERSION } from "@/lib/cgv";
import { campaignsToShow, campaignItems } from "@/lib/campaigns";
import {
  useOrders,
  useSlots,
  useRuptures,
  useDessertStock,
  usePizzaStock,
  useMenu,
  useCategoryOrder,
  useTakeawayLinkStatus,
  useActiveMenuServiceGroups,
  useOptionGroups,
  useTakeawayHours,
  useServiceExceptions,
  useCampaigns,
  submitTakeawayOrderWithCommitment,
  submitDeliveryOrderWithCommitment,
  startOnlinePayment,
  useOnlinePaymentEnabled,
  usePreorderAvailable,
  useDeliverySettings,
  quoteDelivery,
  fetchDeliveryWaves,
  fetchPhoneVoucherPreview,
} from "@/lib/data";
import { computeWaveChoice, isWaveStillOffered } from "@/lib/deliveryWaves";
import { useRestaurant } from "@/lib/restaurant";

import WelcomeScreen from "./WelcomeScreen";
import OrderScreen from "./OrderScreen";
import PizzaCustomizeModal from "./PizzaCustomizeModal";
import FlavorModal from "./FlavorModal";
import CheckoutScreen from "./CheckoutScreen";
import CgvModal from "./CgvModal";
import SlotScreen from "./SlotScreen";
import DeliveryAddressScreen from "./DeliveryAddressScreen";
import PreorderScreen from "./PreorderScreen";
import StatusScreen from "./StatusScreen";
import DessertUpsellModal from "./DessertUpsellModal";
import CampaignModal from "./CampaignModal";
import ServiceConflictBanner from "./ServiceConflictBanner";

// Un rejet métier (créneau complet ou disparu — voir check_slot_capacity
// côté base) ne se résoudra jamais en rejouant la même requête : on ne
// retente que les échecs réseau/transitoires, pour rendre la main plus vite
// avec un message exploitable plutôt que de faire attendre le client
// 3 tentatives pour un refus qui ne changera pas.
function isSlotRejection(err) {
  return /créneau/i.test(err?.message || "");
}
// Livraison : adresse hors zone, minimum non atteint… — même logique, inutile
// de rejouer une requête que le serveur a refusée pour une raison métier.
function isDeliveryRejection(err) {
  return /hors de notre zone|Minimum de commande|Livraison indisponible|Adresse|départ de livraison/i.test(err?.message || "");
}
// Précommande : le stock de desserts du jour (remis à zéro chaque nuit) ne dit rien
// du jour choisi — on ne bloque donc aucun dessert à la commande, la note
// « dans la limite des stocks » prévenant le client qu'une rupture lui sera
// signalée au retrait.
const PREORDER_DESSERT_STOCK = Object.fromEntries(DESSERT_STOCK_GROUPS.map((g) => [g.key, 999]));

async function submitWithRetry(payload, attempt = 1) {
  try {
    if (payload.delivery) {
      const { takeawayNumber, total, emailSent, voucherAmount } = await submitDeliveryOrderWithCommitment(payload);
      return { takeawayNumber, total, emailSent, voucherAmount };
    }
    const { takeawayNumber, emailSent, total, voucherAmount } = await submitTakeawayOrderWithCommitment(payload);
    return { takeawayNumber, emailSent, total, voucherAmount };
  } catch (err) {
    if (!isSlotRejection(err) && !isDeliveryRejection(err) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 400));
      return submitWithRetry(payload, attempt + 1);
    }
    console.error("Échec définitif de l'enregistrement de la commande", err);
    return { error: err?.message || "Échec de l'enregistrement" };
  }
}

function SuspendedScreen({ restaurantName, phone, message }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center px-8 text-center">
      <span className="text-6xl mb-6">⏸️</span>
      <h1 className="display-font text-3xl font-semibold mb-4">{restaurantName}</h1>
      <p className="text-[#c9b8a4] text-lg max-w-md mb-2">{message || "La commande en ligne est temporairement indisponible."}</p>
      {phone && (
        <p className="text-[#c9b8a4] text-lg max-w-md">
          Merci de nous appeler directement au{" "}
          <a href={`tel:${phone.replace(/\s+/g, "")}`} className="font-bold text-[#E8B23D]">
            {phone}
          </a>
          .
        </p>
      )}
    </div>
  );
}

// Écran "fermé aujourd'hui" — remplace la commande en ligne quand aucun
// service (midi/soir) n'est ouvert aujourd'hui (voir isTakeawayClosedToday).
// Affiche aussi les horaires de la semaine pour que le client sache quand
// revenir, plutôt qu'un simple message générique.
function ClosedTodayScreen({ restaurantName, phone, takeawayHours, onStartPreorder }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center px-8 text-center overflow-y-auto py-10">
      <span className="text-6xl mb-6">⏸️</span>
      <h1 className="display-font text-3xl font-semibold mb-2">{restaurantName}</h1>
      <p className="text-[#c9b8a4] text-lg max-w-md mb-6">Fermé aujourd&apos;hui — commande en ligne indisponible.</p>

      <div className="rounded-2xl border border-[#3a2a1f] px-6 py-5 w-full max-w-sm mb-6">
        <div className="text-xs text-[#8a7561] uppercase font-bold mb-3 tracking-wide">Horaires de la semaine</div>
        <div className="flex flex-col gap-2">
          {WEEKDAY_LABELS_FR.map(({ weekday, label }) => {
            const hours = takeawayHours.find((h) => h.weekday === weekday);
            const desc = describeTakeawayHoursToday(hours);
            const isToday = weekday === new Date().getDay();
            return (
              <div key={weekday} className="flex items-center justify-between text-sm gap-3">
                <span className={isToday ? "font-bold text-[#E8B23D]" : "text-[#c9b8a4]"}>{label}</span>
                <span className={desc ? "text-[#f5ede3]" : "text-[#5a4a3a]"}>{desc || "Fermé"}</span>
              </div>
            );
          })}
        </div>
      </div>

      {onStartPreorder && (
        <button
          onClick={onStartPreorder}
          className="tap-scale rounded-full px-10 py-5 text-xl font-bold display-font italic mb-6"
          style={{ background: "#E8B23D", color: "#1a120b", boxShadow: "0 10px 26px rgba(232,178,61,0.28)" }}
        >
          📅 Précommander pour un autre jour
        </button>
      )}

      {phone && (
        <p className="text-[#c9b8a4] text-lg max-w-md">
          Merci de nous appeler directement au{" "}
          <a href={`tel:${phone.replace(/\s+/g, "")}`} className="font-bold text-[#E8B23D]">
            {phone}
          </a>
          .
        </p>
      )}
    </div>
  );
}

export default function TakeawayOrder() {
  const [screen, setScreen] = useState("welcome"); // welcome | delivery-address | preorder-date | order | checkout | slot | done
  const [activeCat, setActiveCat] = useState("pizza");
  const [cart, setCart] = useState([]);
  const [serviceType, setServiceType] = useState(TAKEAWAY_SERVICE_TYPE); // ne change jamais ici, un seul choix possible
  const [tableName, setTableName] = useState("");
  const [customizing, setCustomizing] = useState(null);
  const [flavoring, setFlavoring] = useState(null);
  const [slotChoice, setSlotChoice] = useState(null);
  const [selectedOption, setSelectedOption] = useState(null);
  const [showDessertUpsell, setShowDessertUpsell] = useState(false);
  const [confirmedNumber, setConfirmedNumber] = useState(null);
  const [orderError, setOrderError] = useState(null);
  const [checkPizzaCount, setCheckPizzaCount] = useState(0); // vérif rapide de dispo avant de commander (miroir du flux serveuses)
  const [email, setEmail] = useState(""); // facultatif — suivi de commande par email
  const [emailSent, setEmailSent] = useState(false);
  const [phone, setPhone] = useState(""); // engagement client — numéro brut, aucun rapprochement profil
  const [commitmentAccepted, setCommitmentAccepted] = useState(false); // case CGV, jamais pré-cochée
  // Paiement en ligne (Stripe) : proposé seulement si NEXT_PUBLIC_PAIEMENT_EN_LIGNE=1.
  // Par défaut « sur place » ; en livraison, le paiement en ligne est obligatoire.
  // Et seulement si la Direction l'a activé (général + cet établissement).
  const onlinePaymentAllowed = useOnlinePaymentEnabled();
  const payOnlineOffered = process.env.NEXT_PUBLIC_PAIEMENT_EN_LIGNE === "1" && onlinePaymentAllowed;
  // Par défaut : paiement en ligne dès qu'il est proposé ; le choix du client prime ensuite.
  const [payMethodChoice, setPayMethod] = useState(null);
  const payMethod = payMethodChoice ?? (payOnlineOffered ? "online" : "onsite");
  const [redirectingToPayment, setRedirectingToPayment] = useState(false);
  const [cgvOpen, setCgvOpen] = useState(false);
  const [serviceConflict, setServiceConflict] = useState(null);
  const [activeCampaign, setActiveCampaign] = useState(null); // campagne affichée au début de la commande (voir continueFromWelcome)
  const [seenCampaignIds, setSeenCampaignIds] = useState([]); // une campagne n'est proposée qu'une fois par commande
  const [campaignQueue, setCampaignQueue] = useState([]); // produits de la campagne qui attendent leur choix d'option
  const [resumeAfterChoices, setResumeAfterChoices] = useState(false);
  const [resumeCampaigns, setResumeCampaigns] = useState(false); // campagne suivante / menu, une fois la réponse prise en compte
  const [orderMode, setOrderMode] = useState("pickup"); // pickup | delivery | preorder
  const [preorder, setPreorder] = useState(null); // { date: "YYYY-MM-DD", time: "HH:MM" } — retrait un autre jour (mode preorder)
  const [deliveryInfo, setDeliveryInfo] = useState(null); // { address, instructions, quote } choisis à l'écran adresse
  const [liveQuote, setLiveQuote] = useState(null); // devis recalculé avec le total du panier (frais offerts dès X €, minimum)
  const [confirmedTotal, setConfirmedTotal] = useState(null); // total final renvoyé par le serveur (livraison, ou commande avec bon)
  const [voucher, setVoucher] = useState(null); // bon de réduction du numéro saisi (aperçu) : { amount, expiresAt }
  const [confirmedVoucher, setConfirmedVoucher] = useState(null); // montant du bon réellement déduit (réponse serveur)

  const { orders } = useOrders();
  const { slots } = useSlots();
  const { ruptures } = useRuptures();
  const { dessertStock } = useDessertStock();
  const { pizzaStock } = usePizzaStock();
  const { menuItems } = useMenu();
  const activeServiceGroups = useActiveMenuServiceGroups();
  const { categoryOrder } = useCategoryOrder();
  const { suspended, loading: suspendedLoading } = useTakeawayLinkStatus();
  const restaurant = useRestaurant();
  const { forItem: optionGroupsForItem } = useOptionGroups();
  const { takeawayHours, loading: hoursLoading } = useTakeawayHours();
  const { serviceExceptions } = useServiceExceptions();
  const { campaigns } = useCampaigns();
  const { deliverySettings } = useDeliverySettings();
  const isDelivery = orderMode === "delivery" && Boolean(deliveryInfo);
  const isPreorder = orderMode === "preorder" && Boolean(preorder);
  // Précommande proposée seulement si la migration SQL est jouée ET qu'il reste un jour ouvert à venir.
  const preorderAvailable = usePreorderAvailable();

  const todayISO = () => new Date().toISOString().slice(0, 10);
  const hoursToday = takeawayHours.find((h) => h.weekday === new Date().getDay());
  const closedToday = !hoursLoading && isTakeawayClosedToday(todayISO(), hoursToday, serviceExceptions);
  const hoursNoteToday = !closedToday ? describeTakeawayHoursToday(hoursToday) : null;
  const preorderDays = useMemo(
    () => (hoursLoading ? [] : preorderDayOptions(todayStr(), takeawayHours, serviceExceptions)),
    [hoursLoading, takeawayHours, serviceExceptions]
  );
  const canPreorder = preorderAvailable && preorderDays.length > 0;

  function requiredOptionsUnavailable(m) {
    return optionGroupsForItem(m).some((g) => {
      if (!g.required) return false;
      const avail = g.options.filter((o) => !(ruptures || []).includes(optionRuptureKey(g.id, o.name)));
      return avail.length === 0;
    });
  }
  const dessertUpsellItems = useMemo(
    () =>
      availableTakeawayDesserts(menuItems, DESSERT_STOCK_GROUPS, {
        ruptures,
        dessertStock,
        orders,
        activeServiceGroups,
        requiredOptionsUnavailable,
      }),
    [menuItems, ruptures, dessertStock, orders, activeServiceGroups]
  );

  const total = useMemo(() => cart.reduce((s, i) => s + lineUnitPrice(i) * i.qty, 0), [cart]);

  // Bon de réduction rattaché au numéro saisi (voucher_by_phone.sql) : simple
  // aperçu pour prévenir le client avant de valider — la déduction réelle est
  // faite côté serveur à la création de la commande.
  useEffect(() => {
    if (!isValidPhoneFr(phone)) {
      setVoucher(null);
      return undefined;
    }
    let cancelled = false;
    const t = setTimeout(async () => {
      const v = await fetchPhoneVoucherPreview(normalizePhoneFr(phone));
      if (!cancelled) setVoucher(v);
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [phone]);
  const itemCount = useMemo(() => cart.reduce((s, i) => s + i.qty, 0), [cart]);

  // Livraison : à l'écran panier, on redemande le devis avec le vrai total
  // (livraison offerte à partir d'un montant, minimum de commande). Le serveur
  // recalcule de toute façon à la commande ; ceci sert à afficher le bon prix.
  useEffect(() => {
    if (!isDelivery || screen !== "checkout") return;
    let cancelled = false;
    const { address } = deliveryInfo;
    quoteDelivery({ lat: address.lat, lng: address.lng, postalCode: address.postcode, subtotal: total, cityCode: address.citycode })
      .then((q) => {
        if (!cancelled) setLiveQuote(q);
      })
      .catch((err) => {
        console.error("Devis de livraison impossible", err);
        if (!cancelled) setLiveQuote(deliveryInfo.quote);
      });
    return () => {
      cancelled = true;
    };
  }, [isDelivery, screen, total, deliveryInfo]);
  const pizzaCount = useMemo(() => countOvenItems(cart), [cart]);

  // Un produit "service midi/soir uniquement" ne peut pas rejoindre un panier
  // qui contient déjà un produit de l'autre service — voir conflictingCartItem.
  function blockedByServiceConflict(item) {
    // Précommande : le service est fixé par l'heure de retrait choisie (comme pour
    // une commande programmée par l'équipe), pas seulement par le contenu du panier.
    if (isPreorder && item.serviceRestriction) {
      const chosenGroup = slotServiceGroup(preorder.time);
      if (chosenGroup && item.serviceRestriction !== chosenGroup) {
        setServiceConflict(
          `"${item.name}" est réservé au service ${item.serviceRestriction === "midi" ? "midi" : "soir"}, mais l'heure de retrait choisie (${preorder.time}) est au service ${chosenGroup}. Modifiez l'heure de retrait pour l'ajouter.`
        );
        return true;
      }
    }
    const conflict = conflictingCartItem(cart, item);
    if (!conflict) return false;
    setServiceConflict(
      `"${item.name}" est réservé au service ${item.serviceRestriction === "midi" ? "midi" : "soir"}, mais votre panier contient déjà "${conflict.name}" (service ${conflict.serviceRestriction}). Passez d'abord cette commande, puis recommencez pour l'autre service.`
    );
    return true;
  }
  // `extra` (facultatif, formules) : { modifiers } d'une pizza personnalisée.
  function addItem(item, note, extra) {
    const mods = extra?.modifiers || [];
    if (blockedByServiceConflict(item)) return;
    setCart((prev) => {
      const existing = prev.find((i) => cartSignature(i.id, i.note, i.modifiers) === cartSignature(item.id, note, mods));
      let next = existing
        ? prev.map((i) => (i === existing ? { ...i, qty: i.qty + 1 } : i))
        : [...prev, { ...item, qty: 1, note: note || null, modifiers: mods }];
      return withAutoFocaccia(next, item, undefined, menuItems);
    });
  }
  function addCustomizedPizza(pizzaItem, removedItems, addedItems) {
    if (blockedByServiceConflict(pizzaItem)) {
      setCustomizing(null);
      return;
    }
    const modifiers = [
      ...removedItems.map((i) => ({ name: i.name, price: i.price })),
      ...addedItems.map((i) => ({ name: i.name, price: i.price })),
    ];
    setCart((prev) => {
      const sig = cartSignature(pizzaItem.id, null, modifiers);
      const existing = prev.find((i) => cartSignature(i.id, i.note, i.modifiers) === sig);
      if (existing) return prev.map((i) => (i === existing ? { ...i, qty: i.qty + 1 } : i));
      return [...prev, { ...pizzaItem, qty: 1, note: null, modifiers }];
    });
    setCustomizing(null);
  }
  function changeQty(id, note, modifiers, delta) {
    const sig = cartSignature(id, note, modifiers);
    setCart((prev) => prev.map((i) => (cartSignature(i.id, i.note, i.modifiers) === sig ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0));
  }
  // Retour de Stripe après abandon (bouton « retour ») : on libère tout de suite
  // la réservation de créneau au lieu d'attendre qu'elle expire.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    if (q.get("paiement") !== "annule") return;
    const holdId = q.get("hold");
    if (holdId) {
      fetch("/api/paiement/statut", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holdId }),
      }).catch(() => {});
    }
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  function resetAll() {
    setCart([]);
    setTableName("");
    setActiveCat("pizza");
    setSlotChoice(null);
    setSelectedOption(null);
    setConfirmedNumber(null);
    setOrderError(null);
    setShowDessertUpsell(false);
    setActiveCampaign(null);
    setSeenCampaignIds([]);
    setResumeCampaigns(false);
    setCheckPizzaCount(0);
    setPhone("");
    setEmail("");
    setEmailSent(false);
    setCommitmentAccepted(false);
    setCgvOpen(false);
    setOrderMode("pickup");
    setPreorder(null);
    setDeliveryInfo(null);
    setLiveQuote(null);
    setConfirmedTotal(null);
    setVoucher(null);
    setConfirmedVoucher(null);
    setScreen("welcome");
  }

  // Vérif de dispo affichée en haut de l'écran de commande — même calcul que le
  // flux serveuses (StaffOrderFlow) : on annonce le créneau le plus proche pour
  // N pizzas sans rien réserver, pour que le client sache avant de composer son
  // panier. Masqué si aucun créneau n'est configuré (rien de pertinent à dire).
  const checkSlotChoice = checkPizzaCount > 0 ? computeSlotOptions(orders, slots, checkPizzaCount, TAKEAWAY_SLOT_MARGIN_MINUTES) : null;
  // Précommande : la vérif de dispo du jour n'a pas de sens, on rappelle plutôt le jour et l'heure
  // de retrait choisis (modifiables).
  const preorderBanner = isPreorder ? (
    <div className="px-5 py-3 border-b flex items-center justify-between gap-3 flex-wrap" style={{ borderColor: "#3a2a1f" }}>
      <span className="text-sm font-bold capitalize" style={{ color: "#E8B23D" }}>
        📅 Précommande — retrait {describePreorder(preorder)}
      </span>
      <button onClick={() => setScreen("preorder-date")} className="text-sm font-bold underline underline-offset-2 tap-scale" style={{ color: "#c9b8a4" }}>
        Modifier
      </button>
    </div>
  ) : null;
  const availabilityBanner =
    slots.length > 0 && !isPreorder ? (
      <div className="px-5 py-3 border-b flex items-center gap-3 flex-wrap" style={{ borderColor: "#3a2a1f" }}>
        <span className="text-sm font-bold" style={{ color: "#b9a692" }}>
          ⏱️ Vérifier une dispo avant de commander :
        </span>
        <select
          value={checkPizzaCount}
          onChange={(e) => setCheckPizzaCount(Number(e.target.value))}
          className="rounded-lg px-3 py-2 text-sm"
          style={{ background: "#1c1410", border: "1px solid #3a2a1f", color: "#f5ede3" }}
        >
          <option value={0}>Nb pizzas…</option>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n} pizza{n > 1 ? "s" : ""}
            </option>
          ))}
        </select>
        {checkSlotChoice && (
          <span className="text-sm font-bold" style={{ color: "#d9a94c" }}>
            {checkSlotChoice.mode === "none" && "😕 Aucune place disponible aujourd'hui"}
            {checkSlotChoice.mode === "single" &&
              checkSlotChoice.options[0] &&
              `🕐 Créneau le plus proche : ${checkSlotChoice.options[0].label} (${checkSlotChoice.options[0].remaining} place${
                checkSlotChoice.options[0].remaining > 1 ? "s" : ""
              })`}
            {checkSlotChoice.mode === "split" &&
              checkSlotChoice.plans[0] &&
              `🕐 Créneau le plus proche : ${checkSlotChoice.plans[0][checkSlotChoice.plans[0].length - 1].label}`}
          </span>
        )}
      </div>
    ) : null;

  function submitOrder(finalPlan, wave = null) {
    const newOrder = {
      items: cart.map(({ id, name, price, cat, qty, note, modifiers }) => ({ id, name, price, cat, qty, note, modifiers, source: "click_and_collect" })),
      serviceType: TAKEAWAY_SERVICE_TYPE,
      name: tableName || "Commande en ligne",
      slotAllocations: finalPlan || [],
      pizzaCount,
      total,
    };
    setOrderError(null);
    setScreen("done");
    const payOnline = payOnlineOffered && (isDelivery || payMethod === "online");
    // Précommande : jour + heure de retrait (aucun créneau four, voir precommandes.sql).
    const preorderPayload = isPreorder ? { date: preorder.date, time: preorder.time } : null;
    const delivery = isDelivery
      ? {
          address: deliveryInfo.address.label,
          postalCode: deliveryInfo.address.postcode,
          city: deliveryInfo.address.city,
          cityCode: deliveryInfo.address.citycode,
          lat: deliveryInfo.address.lat,
          lng: deliveryInfo.address.lng,
          instructions: deliveryInfo.instructions || null,
          wave: wave || null,
        }
      : null;
    if (payOnline) {
      // Pas de commande tout de suite : on réserve le créneau et on part payer chez Stripe.
      setRedirectingToPayment(true);
      startOnlinePayment({
        order: newOrder,
        commitment: {
          phone: normalizePhoneFr(phone),
          email: email.trim(),
          accepted: commitmentAccepted,
          cgvSnapshot: delivery ? CGV_DELIVERY_TEXT : CGV_TEXT,
          cgvVersion: delivery ? CGV_DELIVERY_VERSION : CGV_VERSION,
        },
        ...(delivery ? { delivery } : {}),
        ...(preorderPayload ? { preorder: preorderPayload } : {}),
      })
        .then(({ url }) => {
          window.location.assign(url);
        })
        .catch((err) => {
          setRedirectingToPayment(false);
          setOrderError(err?.message || "Paiement indisponible");
        });
      return;
    }
    submitWithRetry({
      order: newOrder,
      commitment: {
        phone: normalizePhoneFr(phone),
        email: email.trim(),
        accepted: commitmentAccepted,
        cgvSnapshot: delivery ? CGV_DELIVERY_TEXT : CGV_TEXT,
        cgvVersion: delivery ? CGV_DELIVERY_VERSION : CGV_VERSION,
      },
      ...(delivery ? { delivery } : {}),
      ...(preorderPayload ? { preorder: preorderPayload } : {}),
    }).then(({ takeawayNumber, total: serverTotal, emailSent: sent, voucherAmount, error }) => {
      if (error) {
        setOrderError(error);
        return;
      }
      setConfirmedNumber(takeawayNumber);
      setEmailSent(Boolean(sent));
      if (serverTotal != null) setConfirmedTotal(serverTotal);
      setConfirmedVoucher(voucherAmount > 0 ? voucherAmount : null);
    });
  }

  const menuById = useMemo(() => new Map(menuItems.map((m) => [m.id, m])), [menuItems]);

  // Point d'entrée du bouton "Choisir mon créneau →" côté écran panier —
  // propose un dessert une seule fois si le panier n'en contient encore
  // aucun et qu'il y a effectivement quelque chose à proposer aujourd'hui.
  function handleCheckoutConfirm() {
    const hasDessert = cart.some((i) => i.cat === "dessert");
    if (!isPreorder && !hasDessert && dessertUpsellItems.length > 0) {
      setShowDessertUpsell(true);
    } else {
      goToSlot();
    }
  }

  // Début de commande (bouton de l'écran d'accueil) : on propose d'abord les
  // campagnes ouvertes (ex. vente de panettone — voir lib/campaigns.js), une à
  // la fois et chacune une seule fois par commande, puis on ouvre le menu.
  const campaignContext = {
    cart,
    menuById,
    ruptures,
    isBlocked: (item) => Boolean(conflictingCartItem(cart, item)),
    isUnavailable: requiredOptionsUnavailable,
  };
  function continueFromWelcome() {
    const nextCampaign = campaignsToShow(campaigns, { restaurantId: restaurant.id, seenIds: seenCampaignIds, ...campaignContext })[0];
    if (nextCampaign) {
      setActiveCampaign(nextCampaign);
      return;
    }
    setScreen("order");
  }

  // Réponse du client à une campagne : on ajoute au panier les produits choisis
  // (« je réserve » : `selection` = [{ id, qty }]) ou rien, puis on passe à la
  // campagne suivante ou au menu. La reprise passe par un effet pour repartir
  // d'un panier et d'une liste de campagnes vues à jour (sinon la campagne
  // suivante serait choisie d'après l'état d'avant la réponse).
  function answerCampaign(selection = []) {
    const campaign = activeCampaign;
    // Un produit à options (panettone rouge/orange, coffret…) passe par la même
    // fenêtre de choix que dans le menu, une fois par exemplaire : sinon il
    // partait au panier sans option, y compris une option en rupture.
    const needChoice = [];
    for (const { id, qty } of selection) {
      const item = menuById.get(id);
      if (!item) continue;
      const hasOptions = optionGroupsForItem(item).length > 0;
      for (let i = 0; i < qty; i++) {
        if (hasOptions) needChoice.push(item);
        else addItem(item);
      }
    }
    if (campaign) setSeenCampaignIds((ids) => [...ids, campaign.id]);
    setActiveCampaign(null);
    if (needChoice.length > 0) {
      setCampaignQueue(needChoice);
      setResumeAfterChoices(true);
    } else {
      setResumeCampaigns(true);
    }
  }
  // File d'attente des choix d'options de la campagne : on ouvre la fenêtre
  // d'un produit à la fois, puis on reprend (campagne suivante / menu).
  useEffect(() => {
    if (flavoring) return;
    if (campaignQueue.length > 0) {
      setFlavoring(campaignQueue[0]);
      setCampaignQueue((q) => q.slice(1));
    } else if (resumeAfterChoices) {
      setResumeAfterChoices(false);
      setResumeCampaigns(true);
    }
  }, [campaignQueue, flavoring, resumeAfterChoices]);
  useEffect(() => {
    if (!resumeCampaigns) return;
    setResumeCampaigns(false);
    continueFromWelcome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeCampaigns]);

  // Livraison par départs groupés (un seul livreur) : au lieu des créneaux four
  // libres, on propose les départs du secteur du client qui ont encore de la
  // place — voir lib/deliveryWaves.js. Le quota est revérifié par la base.
  const wavesMode = isDelivery && Boolean(deliverySettings?.wavesEnabled);
  async function computeWavesChoice() {
    const waves = await fetchDeliveryWaves(deliveryInfo.address.citycode);
    const now = new Date();
    const usable = restrictSlotsForCart(slots, cart);
    return computeWaveChoice({
      waves,
      slots: usable,
      needed: pizzaCount,
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
      marginMinutes: TAKEAWAY_SLOT_MARGIN_MINUTES,
      remainingFor: (slot) => remainingForSlot(orders, slot, usable),
      fillPlan: (label, needed) => backwardFillPlanWithScheduled(orders, usable, label, needed),
    });
  }

  async function goToSlot() {
    // Précommande : pas de créneau four à choisir, l'heure de retrait l'est déjà.
    if (isPreorder) {
      submitOrder([]);
      return;
    }
    if (wavesMode) {
      try {
        const choice = await computeWavesChoice();
        setSelectedOption(null);
        setSlotChoice(choice);
        setScreen("slot");
      } catch (err) {
        console.error("Départs de livraison indisponibles", err);
        setOrderError("Impossible de charger les départs de livraison. Merci de réessayer.");
        setScreen("done");
      }
      return;
    }
    if (pizzaCount === 0) {
      submitOrder(null);
      return;
    }
    const choice = computeSlotOptions(orders, restrictSlotsForCart(slots, cart), pizzaCount, TAKEAWAY_SLOT_MARGIN_MINUTES);
    setSelectedOption(null);
    setSlotChoice(choice);
    setScreen("slot");
  }

  // Revérifie le créneau choisi juste avant de valider — un client a pu
  // rester plusieurs minutes sur l'écran de créneau (hésitation, distraction)
  // sans jamais revoir son choix rafraîchi entre-temps. Si le créneau n'est
  // plus valable (marge de sécurité dépassée, ou rempli par d'autres
  // commandes), on rafraîchit la liste au lieu de valider un horaire déjà
  // entamé — le client revoit alors le nouveau créneau le plus proche et doit
  // confirmer à nouveau, plutôt que d'être basculé silencieusement.
  async function handleSlotConfirm() {
    if (wavesMode) {
      if (!selectedOption) return;
      try {
        const fresh = await computeWavesChoice();
        if (isWaveStillOffered(fresh, selectedOption.wave)) {
          submitOrder(selectedOption.plan, selectedOption.wave);
          return;
        }
        setSlotChoice(fresh);
        setSelectedOption(null);
      } catch (err) {
        console.error("Départs de livraison indisponibles", err);
        setOrderError("Impossible de vérifier le départ de livraison. Merci de réessayer.");
        setScreen("done");
      }
      return;
    }
    if (!selectedOption) {
      submitOrder(null);
      return;
    }
    const { valid, freshChoice } = isSlotChoiceStillOffered(orders, restrictSlotsForCart(slots, cart), pizzaCount, TAKEAWAY_SLOT_MARGIN_MINUTES, selectedOption);
    if (valid) {
      submitOrder(selectedOption.plan);
      return;
    }
    setSlotChoice(freshChoice);
    setSelectedOption(null);
  }

  // Écran d'accueil → « Me faire livrer » : on commence par l'adresse, pour
  // refuser tout de suite une adresse hors zone avant que le client compose
  // son panier.
  function startDelivery() {
    setOrderMode("delivery");
    setPreorder(null);
    setScreen("delivery-address");
  }
  function startPickup() {
    setOrderMode("pickup");
    setPreorder(null);
    setDeliveryInfo(null);
    setLiveQuote(null);
    continueFromWelcome();
  }
  // « Précommander pour un autre jour » : on choisit d'abord le jour et l'heure de
  // retrait, puis on compose le panier (les campagnes du jour ne sont pas proposées).
  function startPreorder() {
    setOrderMode("preorder");
    setDeliveryInfo(null);
    setLiveQuote(null);
    setScreen("preorder-date");
  }
  function confirmPreorder(choice) {
    // Si le client change d'heure alors que son panier contient un produit « midi
    // seulement » / « soir seulement » devenu incompatible, on le retire et on le dit.
    const group = slotServiceGroup(choice.time);
    const kept = cart.filter((i) => !i.serviceRestriction || i.serviceRestriction === group);
    if (kept.length !== cart.length) {
      setCart(kept);
      setServiceConflict(`Certains produits ont été retirés de votre panier : ils ne sont pas servis au service ${group} (retrait à ${choice.time}).`);
    }
    setPreorder(choice);
    setScreen("order");
  }
  function confirmDeliveryAddress(info) {
    setDeliveryInfo(info);
    setLiveQuote(info.quote);
    continueFromWelcome();
  }

  function doneMessage() {
    if (isDelivery) {
      const eta = deliverySettings?.estimatedMinutes ? ` (environ ${deliverySettings.estimatedMinutes} min après la préparation)` : "";
      const totalTxt = confirmedTotal != null ? ` Total à régler au livreur : ${eur(confirmedTotal)}.` : "";
      const voucherTxt = confirmedVoucher ? ` 🎁 Ton bon de ${eur(confirmedVoucher)} est déduit.` : "";
      return `Merci ${tableName ? tableName + " " : ""}— ta commande sera livrée à l'adresse indiquée${eta}.${voucherTxt}${totalTxt}${emailSent ? " Un email avec le lien de suivi vient de t'être envoyé." : ""}`;
    }
    const voucherTxt = confirmedVoucher
      ? ` 🎁 Ton bon de ${eur(confirmedVoucher)} est déduit${confirmedTotal != null ? " : il te reste " + eur(confirmedTotal) + " à régler" : ""}.`
      : "";
    if (isPreorder) {
      return `Merci ${tableName ? tableName + " " : ""}— ta précommande est enregistrée pour ${describePreorder(preorder)}. Présente-toi à l'heure choisie avec ton nom ou ton numéro de téléphone, et règle sur place.${voucherTxt}${emailSent ? " Un email avec le lien de suivi vient de t'être envoyé." : ""}`;
    }
    return `Merci ${tableName ? tableName + " " : ""}— rends-toi sur place pour récupérer ta commande et régler.${voucherTxt}${emailSent ? " Un email avec le lien de suivi vient de t'être envoyé." : ""}`;
  }

  if (suspendedLoading) {
    return (
      <div className="kiosk-root">
        <div className="flex-1 flex items-center justify-center">
          <p className="text-[#8a7561] text-sm">Chargement…</p>
        </div>
      </div>
    );
  }

  if (suspended) {
    return (
      <div className="kiosk-root">
        <SuspendedScreen restaurantName={restaurant.name} phone={restaurant.phone} />
      </div>
    );
  }

  if (closedToday && screen === "welcome") {
    return (
      <div className="kiosk-root">
        <ClosedTodayScreen
          restaurantName={restaurant.name}
          phone={restaurant.phone}
          takeawayHours={takeawayHours}
          onStartPreorder={canPreorder ? startPreorder : undefined}
        />
      </div>
    );
  }

  return (
    <div className="kiosk-root">
      {screen === "welcome" && (
        <WelcomeScreen
          onStart={startPickup}
          onStartDelivery={deliverySettings ? startDelivery : undefined}
          onStartPreorder={canPreorder ? startPreorder : undefined}
          testDelivery={Boolean(deliverySettings?.testOnly)}
          restaurantName={restaurant.name}
          hoursNote={hoursNoteToday}
        />
      )}

      {screen === "delivery-address" && (
        <DeliveryAddressScreen
          restaurantName={restaurant.name}
          initial={deliveryInfo}
          onBack={() => setScreen("welcome")}
          onConfirm={confirmDeliveryAddress}
        />
      )}

      {screen === "preorder-date" && (
        <PreorderScreen
          restaurantName={restaurant.name}
          days={preorderDays}
          initial={preorder}
          onBack={() => {
            if (preorder) {
              setScreen("order");
            } else {
              setOrderMode("pickup");
              setScreen("welcome");
            }
          }}
          onConfirm={confirmPreorder}
        />
      )}

      {screen === "order" && (
        <OrderScreen
          activeCat={activeCat}
          setActiveCat={setActiveCat}
          categoryOrder={categoryOrder.client}
          cart={cart}
          addItem={addItem}
          onPizzaTap={setCustomizing}
          onGlaceTap={setFlavoring}
          changeQty={changeQty}
          total={total}
          itemCount={itemCount}
          onCancel={resetAll}
          onCheckout={() => setScreen("checkout")}
          aperoMode={false}
          ruptures={ruptures}
          orders={isPreorder ? [] : orders}
          dessertStock={isPreorder ? PREORDER_DESSERT_STOCK : dessertStock}
          pizzaStock={isPreorder ? undefined : pizzaStock}
          menu={menuItems}
          restaurantName={restaurant.name}
          showPhotos={true}
          clientView
          serviceType={serviceType}
          topBanner={
            <>
              <ServiceConflictBanner message={serviceConflict} onDismiss={() => setServiceConflict(null)} />
              {preorderBanner || availabilityBanner}
            </>
          }
          onFinishApero={() => {}}
          dessertStockNote="🍰 Nos desserts sont proposés dans la limite des stocks disponibles. En cas de rupture, on vous prévient au retrait de la commande."
        />
      )}

      {customizing && (
        <PizzaCustomizeModal
          pizza={customizing}
          menu={menuItems}
          onClose={() => setCustomizing(null)}
          onConfirm={(removedItems, addedItems) => addCustomizedPizza(customizing, removedItems, addedItems)}
        />
      )}

      {activeCampaign && (
        <CampaignModal
          campaign={activeCampaign}
          items={campaignItems(activeCampaign, campaignContext)}
          onReserve={answerCampaign}
          onSkip={() => answerCampaign([])}
        />
      )}

      {showDessertUpsell && (
        <DessertUpsellModal
          items={dessertUpsellItems}
          cart={cart}
          addItem={addItem}
          changeQty={changeQty}
          onGlaceTap={setFlavoring}
          onContinue={() => {
            setShowDessertUpsell(false);
            goToSlot();
          }}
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
            // Si ouvert depuis le popup dessert (showDessertUpsell), celui-ci
            // reste affiché après l'ajout — c'est son propre bouton
            // "Continuer →" qui fait avancer vers le choix de créneau.
          }}
        />
      )}

      {screen === "checkout" && (
        <CheckoutScreen
          cart={cart}
          changeQty={changeQty}
          total={total}
          pizzaCount={pizzaCount}
          serviceType={serviceType}
          setServiceType={setServiceType}
          serviceTypeOptions={[TAKEAWAY_SERVICE_TYPE]}
          tableName={tableName}
          setTableName={setTableName}
          onBack={() => setScreen("order")}
          onConfirm={handleCheckoutConfirm}
          requireCommitment
          phone={phone}
          setPhone={setPhone}
          voucher={voucher}
          email={email}
          setEmail={process.env.NEXT_PUBLIC_EMAIL_SUIVI === "1" || (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("test") === "livraison") ? setEmail : undefined}
          commitmentAccepted={commitmentAccepted}
          setCommitmentAccepted={setCommitmentAccepted}
          onOpenCgv={() => setCgvOpen(true)}
          delivery={isDelivery ? { addressLabel: deliveryInfo.address.label, quote: liveQuote || deliveryInfo.quote } : undefined}
          payOnlineOffered={payOnlineOffered}
          payOnlineForced={payOnlineOffered && isDelivery}
          payMethod={payMethod}
          setPayMethod={setPayMethod}
          preorderLabel={isPreorder ? describePreorder(preorder) : undefined}
        />
      )}

      {cgvOpen && <CgvModal onClose={() => setCgvOpen(false)} delivery={isDelivery} />}

      {screen === "slot" && (
        <SlotScreen
          pizzaCount={pizzaCount}
          slotChoice={slotChoice}
          selectedOption={selectedOption}
          setSelectedOption={setSelectedOption}
          allSlotsConfigured={slots.length > 0}
          onBack={() => setScreen("checkout")}
          onConfirm={handleSlotConfirm}
          deliveryWaves={wavesMode}
          note={
            isDelivery && deliverySettings?.estimatedMinutes
              ? wavesMode
                ? `🛵 Le livreur part à l'heure choisie, livraison environ ${deliverySettings.estimatedMinutes} min plus tard.`
                : `🛵 Livraison environ ${deliverySettings.estimatedMinutes} min après ce créneau.`
              : undefined
          }
        />
      )}

      {screen === "done" && orderError && (
        <StatusScreen
          title="Commande non enregistrée"
          subtitle={`${orderError} Merci de recommencer, ou d'appeler directement le restaurant.`}
          success={false}
          onDone={resetAll}
        />
      )}
      {screen === "done" && !orderError && redirectingToPayment && (
        <div className="flex-1 flex flex-col items-center justify-center px-8 text-center">
          <div className="text-5xl mb-4">💳</div>
          <h2 className="text-2xl font-bold" style={{ color: "#f5ebdd" }}>Redirection vers le paiement…</h2>
          <p className="mt-3 text-[#c9b8a4]">
            {isPreorder ? "Vous allez régler votre précommande sur la page de paiement sécurisée." : "Votre créneau est réservé 5 minutes. Réglez vite, il sera ensuite libéré."}
          </p>
        </div>
      )}
      {screen === "done" && !orderError && !redirectingToPayment && (
        <StatusScreen title={isPreorder ? "Précommande enregistrée !" : "Commande envoyée !"} subtitle={doneMessage()} success onDone={resetAll} bigNumber={confirmedNumber} />
      )}
    </div>
  );
}
