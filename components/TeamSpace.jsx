"use client";

import { useEffect, useRef, useState } from "react";
import { useOrders, useSlots, useTestMode, setTestModeEnabled, deleteAllTestOrders, updateOrder, useDeliverySettings } from "@/lib/data";
import { computeScheduledOrderSlotAllocations, recomputeScheduledOrderSlotAllocations, recomputeImmediateOrderSlotAllocations, hasUnseenSatAddition, isOrderActiveToday } from "@/lib/business";
import { playAutonomousOrderChime, preloadCustomSound } from "@/lib/sound";
import { useRestaurant, useRestaurantFilter } from "@/lib/restaurant";
import { useRegleesEnLigneEnabled, isDeferredOrder } from "@/lib/caisse";

import KitchenBoard from "./team/KitchenBoard";
import FinitionBoard from "./team/FinitionBoard";
import BoissonBoard from "./team/BoissonBoard";
import DessertCafeBoard from "./team/DessertCafeBoard";
import StaffOrderFlow from "./team/StaffOrderFlow";
import ServiceBoard from "./team/ServiceBoard";
import CaisseBoard from "./team/CaisseBoard";
import EnCaisseZone from "./team/EnCaisseZone";
import DejaRegleesBoard from "./team/DejaRegleesBoard";
import DeliveryBoard from "./team/DeliveryBoard";
import ScheduledOrdersList from "./team/ScheduledOrdersList";
import ScheduledOrderFlow from "./team/ScheduledOrderFlow";
import SlotsAdmin from "./team/SlotsAdmin";
import RupturesAdmin from "./team/RupturesAdmin";
import DessertStockAdmin from "./team/DessertStockAdmin";
import PizzaStockAdmin from "./team/PizzaStockAdmin";
import TimingStatsAdmin from "./team/TimingStatsAdmin";
import MenuAdmin from "./team/MenuAdmin";
import MaintenanceAdmin from "./team/MaintenanceAdmin";
import RoomLayoutEditor from "./team/RoomLayoutEditor";
import TableCombinationsAdmin from "./team/TableCombinationsAdmin";
import ServicesAdmin from "./team/ServicesAdmin";
import ReservationsBoard from "./team/ReservationsBoard";
import ServiceTypesAdmin from "./team/ServiceTypesAdmin";
import TablesAdmin from "./team/TablesAdmin";
import ApprovisionnementAdmin from "./team/ApprovisionnementAdmin";
import LoyaltyAdmin from "./team/LoyaltyAdmin";
import PointageKiosk from "./team/PointageKiosk";
import StaffManagement from "./team/StaffManagement";
import PresenceDashboard from "./team/PresenceDashboard";
import RegularisationAdmin from "./team/RegularisationAdmin";
import CleaningBoard from "./team/CleaningBoard";
import TemperatureLog from "./team/TemperatureLog";
import TemperatureTile from "./team/TemperatureTile";
import QuimperleList from "./team/QuimperleList";
import SecretSanta from "./team/SecretSanta";
import EssentialsBoard from "./team/EssentialsBoard";

const ZONE_LABELS = {
  "secret-santa": " · Secret Santa",
  equipe: " · Écrans équipe",
  menage: " · Ménage / Hygiène",
  temperature: " · Température transport",
  "liste-quimperle": " · Liste Quimperlé",
  commandes: " · Commandes/Service",
  "avant-service": " · À checker avant le service",
  reservation: " · Tables / Réservation",
  logistique: " · Logistique service",
  fidelite: " · Fidélité",
  personnel: " · Personnel",
  essentiels: " · Les essentiels obligatoires",
};

export default function TeamSpace({ onExit }) {
  const [zone, setZone] = useState(null); // null | "secret-santa" | "equipe" | "menage" | "temperature" | "liste-quimperle" | "commandes" | "avant-service" | "reservation" | "logistique" | "fidelite" | "personnel" | "essentiels"
  const [tab, setTab] = useState(null);
  const [schedulingNew, setSchedulingNew] = useState(false);
  // Table pré-cochée quand la prise de commande est lancée depuis le plan du
  // board réservations (« Prise de commande » sur une table sans commande).
  const [orderPrefillTableIds, setOrderPrefillTableIds] = useState(null);
  const { orders } = useOrders();
  // Onglet « Livraisons » : visible dès que la livraison est activée pour ce
  // restaurant, ou s'il reste une livraison du jour à l'écran (même si on vient
  // de la désactiver).
  const { deliverySettings } = useDeliverySettings();
  const deliveriesInProgress = orders.filter((o) => o.deliveryStatus && o.deliveryStatus !== "annulee" && o.deliveryStatus !== "livree").length;
  const registerEnabled = useRegleesEnLigneEnabled();
  const deferredCount = orders.filter((o) => isDeferredOrder(o) && isOrderActiveToday(o)).length;
  const showDeliveryTab = Boolean(deliverySettings) || orders.some((o) => o.deliveryStatus);
  const deliveryTabLabel = `🛵 Livraisons${deliveriesInProgress > 0 ? ` (${deliveriesInProgress})` : ""}`;
  const { slots } = useSlots();
  const { testMode } = useTestMode();
  const restaurantFilter = useRestaurantFilter();
  const restaurant = useRestaurant(restaurantFilter);
  // Vu depuis l'espace Direction : accès complet comme l'équipe du restaurant
  // (plus de lecture seule). Seules les automatisations de fond des appareils
  // sur place (carillon, recalcul des créneaux) restent réservées à l'équipe.
  const fromDirection = Boolean(restaurantFilter);
  const readOnly = false;

  // Carillon "commande autonome" (click & collect passé par le client, ou
  // ajout /sat sur une table) — pour qu'une équipe occupée sur un autre
  // écran ne la manque pas. Monté ici (racine de l'espace équipe) plutôt que
  // dans un board précis : il sonne quel que soit l'onglet ouvert. Pas de
  // rattrapage sonore pour ce qui existait déjà à l'ouverture de l'écran, ni
  // en mode test, ni côté Direction (lecture seule).
  const seenOrderIdsRef = useRef(null);
  const seenSatSignatureRef = useRef(null);
  useEffect(() => {
    if (!fromDirection && restaurant.notificationSoundUrl) preloadCustomSound(restaurant.notificationSoundUrl);
  }, [fromDirection, restaurant.notificationSoundUrl]);
  useEffect(() => {
    if (fromDirection) return;
    if (seenOrderIdsRef.current == null) {
      seenOrderIdsRef.current = new Set(orders.map((o) => o.id));
      seenSatSignatureRef.current = new Map(
        orders.filter((o) => hasUnseenSatAddition(o)).map((o) => [o.id, o.satAdditionAt])
      );
      return;
    }
    let shouldPlay = false;
    for (const o of orders) {
      if (!o.isTest) {
        if (!seenOrderIdsRef.current.has(o.id) && (o.items || []).some((it) => it.source === "click_and_collect")) {
          shouldPlay = true;
        }
        if (hasUnseenSatAddition(o)) {
          if (seenSatSignatureRef.current.get(o.id) !== o.satAdditionAt) shouldPlay = true;
          seenSatSignatureRef.current.set(o.id, o.satAdditionAt);
        } else {
          seenSatSignatureRef.current.delete(o.id);
        }
      }
      seenOrderIdsRef.current.add(o.id);
    }
    if (shouldPlay) playAutonomousOrderChime(restaurant.notificationSoundUrl);
  }, [orders, fromDirection]);

  // Écrit une répartition de créneaux recalculée sur une commande (programmée
  // ou prise le jour même) — jamais autre chose (voir updateOrder, qui
  // n'envoie que les clés fournies). Garde-fou : si le total calculé ne
  // correspond pas au nombre de pizzas réel de la commande, on n'écrit rien
  // plutôt que de risquer une donnée fausse, et on le signale.
  function writeRecomputedSlotAllocations(orderId, slotAllocations) {
    const order = orders.find((o) => o.id === orderId);
    const total = slotAllocations.reduce((s, a) => s + a.qty, 0);
    if (!order || total !== order.pizzaCount) {
      console.error("Répartition de créneau programmée incohérente, écriture annulée", { orderId, total, pizzaCount: order?.pizzaCount });
      return;
    }
    updateOrder(orderId, { slotAllocations }).catch((err) => console.error(err));
  }

  // Une commande programmée la veille pour aujourd'hui n'a jamais réservé de
  // vraies places sur les créneaux du jour (voir ScheduledOrderFlow) —
  // remainingForSlot les prend déjà en compte dynamiquement pour le calcul
  // de capacité, mais sans écran équipe ouvert pour déclencher cet effet, la
  // commande elle-même reste affichée sur son seul horaire visé au lieu de
  // sa vraie répartition (ex. "20:30" plutôt que "6×20:10 + 7×20:20 +
  // 7×20:30"). On la fige en base dès qu'un écran équipe est ouvert, pour
  // qu'elle s'affiche partout comme n'importe quelle commande répartie.
  // Non applicable à la vue Direction (lecture seule).
  useEffect(() => {
    if (fromDirection) return;
    computeScheduledOrderSlotAllocations(orders, slots).forEach(({ orderId, slotAllocations }) => writeRecomputedSlotAllocations(orderId, slotAllocations));
  }, [orders, slots, fromDirection]);

  // Si le pizzaiolo ajuste la capacité d'un créneau en cours de service
  // (SlotsAdmin), toute commande programmée déjà répartie mais pas encore
  // enfournée doit en profiter/s'y adapter automatiquement — jamais une
  // commande déjà partie en cuisine, dont la répartition reflète une
  // réalité physique qu'aucun recalcul ne doit bousculer.
  useEffect(() => {
    if (fromDirection) return;
    recomputeScheduledOrderSlotAllocations(orders, slots).forEach(({ orderId, slotAllocations }) => writeRecomputedSlotAllocations(orderId, slotAllocations));
  }, [orders, slots, fromDirection]);

  // Même logique pour une commande "à emporter"/"sur place" classique (pas
  // programmée à l'avance) déjà répartie sur un ou plusieurs créneaux réels :
  // si le pizzaiolo change la capacité d'un créneau après coup (ex. 4 → 5
  // pizzas max), une commande de 6 pizzas restée sur 4+2 doit se retrouver en
  // 5+1 sans intervention, tant qu'elle n'est pas encore enfournée.
  useEffect(() => {
    if (fromDirection) return;
    recomputeImmediateOrderSlotAllocations(orders, slots).forEach(({ orderId, slotAllocations }) => writeRecomputedSlotAllocations(orderId, slotAllocations));
  }, [orders, slots, fromDirection]);

  function goZone(z, defaultTab) {
    setZone(z);
    setTab(defaultTab);
  }

  async function toggleTestMode() {
    if (testMode.enabled) {
      const testCount = orders.filter((o) => o.isTest).length;
      if (testCount > 0) {
        const ok = window.confirm(
          `Désactiver le mode test va supprimer définitivement ${testCount} commande${testCount > 1 ? "s" : ""} de test. Continuer ?`
        );
        if (!ok) return;
      }
      try {
        await deleteAllTestOrders();
        await setTestModeEnabled(false);
      } catch (err) {
        console.error(err);
      }
    } else {
      setTestModeEnabled(true).catch((err) => console.error(err));
    }
  }

  return (
    <div className="kiosk-root--team">
      <div className="flex items-center justify-between gap-2 px-6 py-4 border-b border-[#3a2b1f]">
        <div className="flex items-center gap-3 min-w-0">
          {!readOnly && (
            <button
              onClick={toggleTestMode}
              className="tap-scale text-xs font-bold px-4 py-2 rounded-full border-2 shrink-0"
              style={testMode.enabled ? { background: "#f0c860", borderColor: "#f0c860", color: "#1a120b" } : { borderColor: "#4a3826", color: "#c9b8a4" }}
            >
              🧪 Mode test{testMode.enabled ? " ACTIF" : ""}
            </button>
          )}
          {zone && (
            <button onClick={() => setZone(null)} className="text-[#c9b8a4] text-sm font-semibold tap-scale shrink-0">
              ← Zones
            </button>
          )}
          <span className="display-font text-xl font-semibold truncate min-w-0">
            🧑‍🍳 Espace équipe · {restaurant.name}
            {zone ? ZONE_LABELS[zone] : ""}
          </span>
        </div>
        <button onClick={onExit} className="text-[#c9b8a4] text-sm font-semibold px-4 py-2 rounded-full border border-[#4a3826] tap-scale shrink-0">
          Fermer
        </button>
      </div>

      {!readOnly && testMode.enabled && (
        <div className="px-6 py-2 text-center text-sm font-bold" style={{ background: "#4a3a10", color: "#f0c860" }}>
          🧪 Mode test actif — les commandes créées côté équipe ne comptent pas dans le chiffre du jour et seront supprimées à la désactivation
        </div>
      )}

      {!zone && (
        <div className="flex-1 flex flex-col items-center justify-center gap-6 px-8">
          <button onClick={() => goZone("secret-santa", null)} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🎅</span>
            <span className="display-font text-3xl font-bold">Secret Santa</span>
            <span className="text-[#a88f78]">Découvre à qui tu offres un cadeau · Budget 10 à 20 €</span>
          </button>
          <button onClick={() => goZone("equipe", "kitchen")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🧑‍🍳</span>
            <span className="display-font text-3xl font-bold">Écrans équipe</span>
            <span className="text-[#a88f78]">Four · Finition · Boissons · Dessert/Café · Caisse</span>
          </button>
          <button onClick={() => goZone("menage", "menage")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🧹</span>
            <span className="display-font text-3xl font-bold">Ménage / Hygiène</span>
            <span className="text-[#a88f78]">Tâches du jour · Validation par photo</span>
          </button>
          <TemperatureTile onOpen={() => goZone("temperature", null)} />
          <button onClick={() => goZone("liste-quimperle", "liste-quimperle")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🛒</span>
            <span className="display-font text-3xl font-bold">Liste Quimperlé</span>
            <span className="text-[#a88f78]">Ce qui manque à Quimperlé · Préparé par Riec</span>
          </button>
          <button onClick={() => goZone("commandes", "staff-order")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">📞</span>
            <span className="display-font text-3xl font-bold">Commandes/Service</span>
            <span className="text-[#a88f78]">Prise de commande · Service · Programmées · Caisse</span>
          </button>
          <button onClick={() => goZone("avant-service", "slots")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">✅</span>
            <span className="display-font text-3xl font-bold">À checker avant le service</span>
            <span className="text-[#a88f78]">Créneaux du jour · Desserts du jour</span>
          </button>
          <button onClick={() => goZone("reservation", "resaboard")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🗺️</span>
            <span className="display-font text-3xl font-bold">Tables / Réservation</span>
            <span className="text-[#a88f78]">Réservations · Plan de salle · Tables · Services</span>
          </button>
          <button onClick={() => goZone("logistique", "services")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🛠️</span>
            <span className="display-font text-3xl font-bold">Logistique service</span>
            <span className="text-[#a88f78]">Types de service · Ruptures · Menu</span>
          </button>
          <button onClick={() => goZone("fidelite", "clients")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">⭐</span>
            <span className="display-font text-3xl font-bold">Fidélité</span>
            <span className="text-[#a88f78]">Clients · Points · Bons</span>
          </button>
          <button onClick={() => goZone("personnel", "kiosk")} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">🕐</span>
            <span className="display-font text-3xl font-bold">Personnel</span>
            <span className="text-[#a88f78]">Badgeuse · Gestion du personnel</span>
          </button>
          <button onClick={() => goZone("essentiels", null)} className="tap-scale w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-8 py-10 flex flex-col items-center gap-2">
            <span className="text-5xl mb-2">📌</span>
            <span className="display-font text-3xl font-bold">Les essentiels obligatoires</span>
            <span className="text-[#a88f78]">Affiches · Documents PDF</span>
          </button>
        </div>
      )}

      {zone === "equipe" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("kitchen")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "kitchen" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🔥 Four</button>
            <button onClick={() => setTab("finition")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "finition" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🥗 Finition</button>
            <button onClick={() => setTab("boisson")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "boisson" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🥤 Boissons</button>
            <button onClick={() => setTab("dessert-cafe")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "dessert-cafe" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🍰 Dessert/Café</button>
            <button onClick={() => setTab("service")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "service" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🍽️ Service</button>
            <button onClick={() => setTab("caisse")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "caisse" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>💰 Caisse</button>
            {registerEnabled && <button onClick={() => setTab("deja-reglees")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "deja-reglees" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>✅ Réglées en ligne{deferredCount > 0 ? ` (${deferredCount})` : ""}</button>}
            {showDeliveryTab && <button onClick={() => setTab("livraisons")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "livraisons" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>{deliveryTabLabel}</button>}
            <button onClick={() => setTab("staff-order")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "staff-order" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📞 Prise de commande</button>
            <button onClick={() => setTab("resaboard")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "resaboard" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📋 Réservations</button>
          </div>
          {["kitchen", "finition", "boisson", "dessert-cafe", "service", "caisse", "deja-reglees"].includes(tab) && <EnCaisseZone />}
          {tab === "kitchen" && <KitchenBoard />}
          {tab === "finition" && <FinitionBoard />}
          {tab === "boisson" && <BoissonBoard />}
          {tab === "dessert-cafe" && <DessertCafeBoard />}
          {tab === "service" && <ServiceBoard />}
          {tab === "caisse" && <CaisseBoard readOnly={readOnly} />}
          {tab === "deja-reglees" && <DejaRegleesBoard readOnly={readOnly} />}
          {tab === "livraisons" && <DeliveryBoard readOnly={readOnly} />}
          {tab === "staff-order" && (
            <StaffOrderFlow
              initialTableIds={orderPrefillTableIds}
              onConsumed={() => setOrderPrefillTableIds(null)}
              onOpenServiceTypes={readOnly ? null : () => goZone("logistique", "services")}
            />
          )}
          {tab === "resaboard" && (
            <ReservationsBoard
              onTakeOrder={(tableId) => {
                setOrderPrefillTableIds([tableId]);
                setTab("staff-order");
              }}
            />
          )}
        </>
      )}

      {zone === "essentiels" && <EssentialsBoard canEdit={fromDirection} />}

      {zone === "secret-santa" && <SecretSanta canEdit={fromDirection} />}

      {zone === "menage" && <CleaningBoard canEdit={fromDirection} />}

      {zone === "temperature" && <TemperatureLog canEdit={fromDirection} />}

      {zone === "liste-quimperle" && <QuimperleList canEdit={fromDirection} />}

      {zone === "commandes" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("staff-order")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "staff-order" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📞 Prise de commande</button>
            <button onClick={() => setTab("service")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "service" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🍽️ Service</button>
            <button onClick={() => { setTab("scheduled"); setSchedulingNew(false); }} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "scheduled" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📅 Programmées</button>
            <button onClick={() => setTab("caisse")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "caisse" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>💰 Caisse</button>
            {registerEnabled && <button onClick={() => setTab("deja-reglees")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "deja-reglees" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>✅ Réglées en ligne{deferredCount > 0 ? ` (${deferredCount})` : ""}</button>}
            {showDeliveryTab && <button onClick={() => setTab("livraisons")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "livraisons" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>{deliveryTabLabel}</button>}
          </div>
          {tab === "staff-order" && (
            <StaffOrderFlow
              initialTableIds={orderPrefillTableIds}
              onConsumed={() => setOrderPrefillTableIds(null)}
              onOpenServiceTypes={readOnly ? null : () => goZone("logistique", "services")}
            />
          )}
          {tab === "service" && <EnCaisseZone />}
          {(tab === "caisse" || tab === "deja-reglees") && <EnCaisseZone />}
          {tab === "service" && <ServiceBoard />}
          {tab === "scheduled" && !schedulingNew && <ScheduledOrdersList onNew={() => setSchedulingNew(true)} />}
          {tab === "scheduled" && schedulingNew && <ScheduledOrderFlow onDone={() => setSchedulingNew(false)} />}
          {tab === "caisse" && <CaisseBoard readOnly={readOnly} />}
          {tab === "deja-reglees" && <DejaRegleesBoard readOnly={readOnly} />}
          {tab === "livraisons" && <DeliveryBoard readOnly={readOnly} />}
        </>
      )}

      {zone === "avant-service" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("slots")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "slots" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>⏱️ Créneaux du jour</button>
            <button onClick={() => setTab("desserts")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "desserts" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🍰 Desserts du jour</button>
          </div>
          {tab === "slots" && <SlotsAdmin />}
          {tab === "desserts" && <DessertStockAdmin />}
        </>
      )}

      {zone === "reservation" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("resaboard")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "resaboard" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📋 Réservations</button>
            <button onClick={() => setTab("layout")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "layout" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🗺️ Plan de salle</button>
            <button onClick={() => setTab("tables")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "tables" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🪑 Tables</button>
            <button onClick={() => setTab("combos")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "combos" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🔗 Combinaisons</button>
            <button onClick={() => setTab("services")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "services" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📅 Services</button>
          </div>
          {tab === "resaboard" && (
            <ReservationsBoard
              onTakeOrder={(tableId) => {
                setOrderPrefillTableIds([tableId]);
                goZone("commandes", "staff-order");
              }}
            />
          )}
          {tab === "layout" && <RoomLayoutEditor readOnly={readOnly} />}
          {tab === "tables" && <TablesAdmin />}
          {tab === "combos" && <TableCombinationsAdmin />}
          {tab === "services" && <ServicesAdmin />}
        </>
      )}

      {zone === "logistique" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("services")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "services" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🔀 Types de service</button>
            <button onClick={() => setTab("ruptures")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "ruptures" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🚫 Ruptures</button>
            <button onClick={() => setTab("appro")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "appro" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📦 Approvisionnement</button>
            <button onClick={() => setTab("patons")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "patons" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🍕 Pâtons du jour</button>
            <button onClick={() => setTab("timing")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "timing" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>⏱ Temps de prépa</button>
            <button onClick={() => setTab("newproduct")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "newproduct" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>{fromDirection ? "✏️" : "👁️"} Menu</button>
            <button onClick={() => setTab("maintenance")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "maintenance" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🗑️ Maintenance</button>
          </div>
          {tab === "services" && <ServiceTypesAdmin />}
          {tab === "ruptures" && <RupturesAdmin />}
          {tab === "appro" && <ApprovisionnementAdmin />}
          {tab === "patons" && <PizzaStockAdmin />}
          {tab === "timing" && <TimingStatsAdmin />}
          {tab === "newproduct" && <MenuAdmin canEdit={fromDirection} />}
          {tab === "maintenance" && <MaintenanceAdmin />}
        </>
      )}

      {zone === "fidelite" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("clients")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "clients" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>👤 Clients</button>
          </div>
          {tab === "clients" && <LoyaltyAdmin readOnly={readOnly} />}
        </>
      )}

      {zone === "personnel" && (
        <>
          <div className="flex gap-3 px-6 py-4 overflow-x-auto">
            <button onClick={() => setTab("kiosk")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "kiosk" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🕐 Badgeuse</button>
            <button onClick={() => setTab("staff")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "staff" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>👤 Personnel</button>
            <button onClick={() => setTab("presence")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "presence" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>📊 Présence</button>
            <button onClick={() => setTab("regularisation")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "regularisation" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>🛠️ Régularisation</button>
          </div>
          {tab === "kiosk" && <PointageKiosk readOnly={readOnly} />}
          {tab === "staff" && <StaffManagement readOnly={readOnly} />}
          {tab === "presence" && <PresenceDashboard />}
          {tab === "regularisation" && <RegularisationAdmin readOnly={readOnly} />}
        </>
      )}
    </div>
  );
}
