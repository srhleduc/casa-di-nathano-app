"use client";

import { useEffect, useMemo, useState } from "react";
import {
  useOrders,
  useReservations,
  useServiceTemplates,
  useServiceOverrides,
  useServiceExceptions,
} from "@/lib/data";
import { isOrderActiveToday } from "@/lib/business";
import { servicesForDate } from "@/lib/reservation/services";
import { eur } from "@/lib/menu";

const todayISO = () => new Date().toISOString().slice(0, 10);
const resaStartMin = (r) => {
  const m = /T(\d\d):(\d\d)/.exec(r.requestedAt || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};
import { RestaurantFilterContext, setDirectionRestaurant, useRestaurantsList } from "@/lib/restaurant";
import { signOutManager, useManagerSession } from "@/lib/managerAuth";
import { supabase } from "@/lib/supabaseClient";
import { isPushSupported, getExistingPushSubscription, enablePushNotifications, disablePushNotifications } from "@/lib/push";
import TeamSpace from "../TeamSpace";
import CostPriceAdmin from "./CostPriceAdmin";
import ConsumptionAdmin from "./ConsumptionAdmin";
import SupplierOrdersAdmin from "./SupplierOrdersAdmin";
import LoyaltyMessagesAdmin from "./LoyaltyMessagesAdmin";
import SourceStatsAdmin from "./SourceStatsAdmin";
import MenuCategoryOrderAdmin from "./MenuCategoryOrderAdmin";
import PayrollExportAdmin from "./PayrollExportAdmin";
import NotificationSoundAdmin from "./NotificationSoundAdmin";
import DeliveryAdmin from "./DeliveryAdmin";
import OnlinePaymentAdmin from "./OnlinePaymentAdmin";
import DriversAdmin from "./DriversAdmin";
import ServicesDirectionAdmin from "./ServicesDirectionAdmin";
import FormulasAdmin from "./FormulasAdmin";
import CaisseCodesAdmin from "./CaisseCodesAdmin";
import CampaignsAdmin from "./CampaignsAdmin";
import CategoriesAdmin from "./CategoriesAdmin";
import TeamAccessLogAdmin from "./TeamAccessLogAdmin";
import PendingDevicesBanner from "./PendingDevicesBanner";
import TeamActivityLogAdmin from "./TeamActivityLogAdmin";

function NotificationsToggle() {
  const { session } = useManagerSession();
  const [state, setState] = useState("checking"); // checking | off | on | unsupported | error
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!isPushSupported()) {
      setState("unsupported");
      return;
    }
    getExistingPushSubscription().then((sub) => setState(sub ? "on" : "off"));
  }, []);

  async function toggle() {
    if (state === "on") {
      setState("checking");
      await disablePushNotifications(supabase).catch((err) => console.error(err));
      setState("off");
      return;
    }
    setState("checking");
    setErrorMsg("");
    try {
      await enablePushNotifications(supabase, session.user.id);
      setState("on");
    } catch (err) {
      console.error(err);
      setErrorMsg(err.message || "Échec de l'activation.");
      setState("off");
    }
  }

  if (state === "unsupported") return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        onClick={toggle}
        disabled={state === "checking"}
        className="tap-scale text-xs font-bold px-4 py-2 rounded-full border-2 shrink-0"
        style={state === "on" ? { background: "#f0c860", borderColor: "#f0c860", color: "#1a120b" } : { borderColor: "#4a3826", color: "#c9b8a4" }}
      >
        {state === "on" ? "🔔 Notifications activées" : "🔕 Activer les notifications"}
      </button>
      {errorMsg && <span className="text-xs text-red-400">{errorMsg}</span>}
    </div>
  );
}

export default function DirectionDashboard() {
  // Un manager n'a pas de restaurant propre : RLS lui renvoie les commandes
  // des deux enseignes tant qu'aucun RestaurantFilterContext n'est posé.
  const { orders } = useOrders();
  // Aucun RestaurantFilterContext ici → ces hooks renvoient les lignes des deux
  // enseignes (RLS manager), on répartit ensuite par restaurantId.
  const { reservations } = useReservations();
  const { serviceTemplates } = useServiceTemplates();
  const { serviceOverrides } = useServiceOverrides();
  const { serviceExceptions } = useServiceExceptions();
  const restaurants = useRestaurantsList();
  const [selected, setSelected] = useState(null);
  const [tab, setTab] = useState("overview"); // "overview" | "costprice" | "consumption" | "suppliers" | "messages" | "autonomy"

  // Couverts réservés à afficher par enseigne : service en cours, sinon
  // (si on est entre deux services) le prochain service du jour.
  const coversByRestaurant = useMemo(() => {
    const today = todayISO();
    const d = new Date();
    const nowMin = d.getHours() * 60 + d.getMinutes();
    const out = {};
    for (const r of restaurants) {
      const svcs = servicesForDate(
        today,
        serviceTemplates.filter((t) => t.restaurantId === r.id),
        serviceOverrides.filter((o) => o.restaurantId === r.id),
        serviceExceptions.filter((e) => e.restaurantId === r.id)
      );
      const current = svcs.find((s) => nowMin >= s.startMin && nowMin < s.endMin) || null;
      const next = svcs.filter((s) => s.startMin > nowMin).sort((a, b) => a.startMin - b.startMin)[0] || null;
      const svc = current || next;
      const covers = svc
        ? reservations
            .filter(
              (x) =>
                x.restaurantId === r.id &&
                String(x.requestedAt || "").slice(0, 10) === today &&
                !["cancelled", "no_show"].includes(x.status)
            )
            .filter((x) => {
              const m = resaStartMin(x);
              return m >= svc.startMin && m < svc.endMin;
            })
            .reduce((s, x) => s + (x.partySize || 0), 0)
        : 0;
      out[r.id] = {
        covers,
        label: current
          ? `service en cours · ${current.label}`
          : next
          ? `prochain service · ${next.label} (${next.startTime})`
          : "aucun service aujourd'hui",
        hasService: Boolean(svc),
      };
    }
    return out;
  }, [restaurants, reservations, serviceTemplates, serviceOverrides, serviceExceptions]);

  if (selected) {
    return (
      <RestaurantFilterContext.Provider value={selected}>
        <TeamSpace onExit={() => { setDirectionRestaurant(null); setSelected(null); }} />
      </RestaurantFilterContext.Provider>
    );
  }

  const realOrders = orders.filter((o) => !o.isTest && isOrderActiveToday(o));

  return (
    <div className="kiosk-root--team">
      <div className="flex items-center justify-between px-6 py-4 border-b border-[#3a2b1f]">
        <span className="display-font text-xl font-semibold">🧑‍💼 Espace Direction</span>
        <div className="flex items-center gap-3">
          <NotificationsToggle />
          <button onClick={signOutManager} className="text-[#c9b8a4] text-sm font-semibold px-4 py-2 rounded-full border border-[#4a3826] tap-scale">
            Se déconnecter
          </button>
        </div>
      </div>

      <PendingDevicesBanner />

      <div className="flex gap-3 px-6 py-4 overflow-x-auto">
        <button onClick={() => setTab("overview")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "overview" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          📊 Vue d'ensemble
        </button>
        <button onClick={() => setTab("costprice")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "costprice" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          💰 Coût de revient
        </button>
        <button onClick={() => setTab("consumption")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "consumption" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          📦 Consommation
        </button>
        <button onClick={() => setTab("suppliers")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "suppliers" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🚚 Commande fournisseurs
        </button>
        <button onClick={() => setTab("messages")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "messages" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          ✉️ Messages fidélité
        </button>
        <button onClick={() => setTab("autonomy")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "autonomy" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          📲 Commande autonome
        </button>
        <button onClick={() => setTab("catorder")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "catorder" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          📂 Ordre des catégories
        </button>
        <button onClick={() => setTab("categories")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "categories" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🏷️ Catégories
        </button>
        <button onClick={() => setTab("formulas")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "formulas" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🍽️ Formules
        </button>
        <button onClick={() => setTab("caissecodes")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "caissecodes" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          € Codes caisse
        </button>
        <button onClick={() => setTab("campaigns")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "campaigns" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          📣 Campagnes
        </button>
        <button onClick={() => setTab("payroll")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "payroll" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🧾 Export paie
        </button>
        <button onClick={() => setTab("sound")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "sound" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🔔 Son de notification
        </button>
        <button onClick={() => setTab("delivery")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "delivery" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🛵 Livraison
        </button>
        <button onClick={() => setTab("onlinepay")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "onlinepay" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          💳 Paiement en ligne
        </button>
        <button onClick={() => setTab("drivers")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "drivers" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🧑‍✈️ Livreurs
        </button>
        <button onClick={() => setTab("services")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "services" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🗓️ Services
        </button>
        <button onClick={() => setTab("teamaccess")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "teamaccess" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          🔐 Connexions équipe
        </button>
        <button onClick={() => setTab("teamactivity")} className={`tap-scale shrink-0 rounded-full px-6 py-3 font-bold border-2 ${tab === "teamactivity" ? "border-[#C0392B] bg-[#2c1c14]" : "border-[#3a2b1f]"}`}>
          📋 Activité équipe
        </button>
      </div>

      {tab === "overview" && (
        <div className="flex-1 overflow-y-auto px-6 py-6">
          <p className="text-[#a88f78] text-sm mb-6">
            Ouvre un restaurant pour accéder à tout son espace équipe et y agir comme l'équipe sur place.
          </p>
          {restaurants.length === 0 && <p className="text-[#8a7561]">Chargement…</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {restaurants.map((r) => {
              const restaurantOrders = realOrders.filter((o) => o.restaurantId === r.id);
              const total = restaurantOrders.reduce((s, o) => s + o.total, 0);
              const collected = restaurantOrders.filter((o) => o.status === "servie").reduce((s, o) => s + o.total, 0);
              // Même base que le décompte des pâtons (remainingPizzaStock) :
              // commandes réelles du jour, quel que soit le statut.
              const pizzas = restaurantOrders.reduce((s, o) => s + (o.pizzaCount || 0), 0);
              return (
                <div key={r.id} className="rounded-2xl border border-[#3a2b1f] bg-[#211712] p-6">
                  <div className="display-font text-2xl font-bold mb-1">{r.name}</div>
                  <div className="text-[#a88f78] text-sm mb-5">{r.city}</div>
                  <div className="flex items-end justify-between mb-1">
                    <span className="text-xs text-[#a88f78] uppercase font-bold">Chiffre du jour</span>
                    <span className="display-font text-3xl font-bold text-[#E8B23D]">{eur(total)}</span>
                  </div>
                  <div className="text-xs text-[#8a7561] mb-4">
                    {restaurantOrders.length} commande{restaurantOrders.length > 1 ? "s" : ""} · dont {eur(collected)} déjà encaissé
                  </div>

                  <div className="flex items-end justify-between mb-4">
                    <span className="text-xs text-[#a88f78] uppercase font-bold">Pizzas du jour</span>
                    <span className="display-font text-3xl font-bold" style={{ color: "#C0392B" }}>
                      {pizzas}
                    </span>
                  </div>

                  <div className="flex items-end justify-between mb-1">
                    <span className="text-xs text-[#a88f78] uppercase font-bold">Couverts réservés</span>
                    <span className="display-font text-3xl font-bold" style={{ color: "#D9689F" }}>
                      {coversByRestaurant[r.id]?.covers ?? 0}
                    </span>
                  </div>
                  <div className="text-xs text-[#8a7561] mb-6">
                    {coversByRestaurant[r.id]?.label || "…"}
                  </div>
                  <button
                    onClick={() => { setDirectionRestaurant(r.id); setSelected(r.id); }}
                    className="tap-scale w-full rounded-xl py-4 font-bold"
                    style={{ background: "#C0392B", color: "#fff5ea" }}
                  >
                    Voir le détail →
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === "costprice" && <CostPriceAdmin />}
      {tab === "consumption" && <ConsumptionAdmin />}
      {tab === "suppliers" && <SupplierOrdersAdmin />}
      {tab === "messages" && <LoyaltyMessagesAdmin />}
      {tab === "autonomy" && <SourceStatsAdmin />}
      {tab === "catorder" && <MenuCategoryOrderAdmin />}
      {tab === "categories" && <CategoriesAdmin />}
      {tab === "formulas" && <FormulasAdmin />}
      {tab === "caissecodes" && <CaisseCodesAdmin />}
      {tab === "campaigns" && <CampaignsAdmin />}
      {tab === "payroll" && <PayrollExportAdmin />}
      {tab === "sound" && <NotificationSoundAdmin />}
      {tab === "delivery" && <DeliveryAdmin />}
      {tab === "onlinepay" && <OnlinePaymentAdmin />}
      {tab === "drivers" && <DriversAdmin />}
      {tab === "services" && <ServicesDirectionAdmin />}
      {tab === "teamaccess" && <TeamAccessLogAdmin />}
      {tab === "teamactivity" && <TeamActivityLogAdmin />}
    </div>
  );
}
