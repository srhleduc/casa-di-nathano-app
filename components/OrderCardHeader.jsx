"use client";

import { useState } from "react";
import { serviceTypeBadgeStyle, formatSlotAllocations, isOrderPaid } from "@/lib/business";
import { FullOrderToggleButton, FullOrderPanel } from "./FullOrderPanel";
import OrderVoucher from "./OrderVoucher";
import OrderActiveVouchers from "./team/OrderActiveVouchers";
import EntryInfoButton from "./EntryInfoButton";
import RegisterSendButton from "./team/RegisterSendButton";

// `expandable` : flèche fluo qui déroule la commande complète. À désactiver
// (false) sur les écrans qui affichent déjà toute la commande (Caisse, programmées).
export default function OrderCardHeader({ order, onEdit, onDelete, showTime = true, expandable = true, showRegisterButton = false }) {
  const [open, setOpen] = useState(false);
  return (
    <>
    <OrderVoucher order={order} />
    <OrderActiveVouchers order={order} />
    <div className="flex items-start justify-between mb-2 gap-2 flex-wrap">
      <div className="flex items-center gap-2 flex-wrap min-w-0">
        {order.takeawayNumber != null && (
          <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={{ background: "#C0392B", color: "#fff5ea" }}>
            N°{order.takeawayNumber}
          </span>
        )}
        <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={serviceTypeBadgeStyle(order.serviceType)}>
          {order.serviceType}
        </span>
        {order.deliveryStatus && (
          <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={{ background: "#1c3a52", color: "#9fd0f5" }} title={order.deliveryAddress || "Livraison"}>
            🛵 Livraison
          </span>
        )}
        {isOrderPaid(order) && order.status !== "servie" && (
          <span
            className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap"
            style={{ background: "#204a3a", color: "#a8e8c8" }}
            title="Déjà réglée — ne pas encaisser une deuxième fois"
          >
            💰 Déjà payée
          </span>
        )}
        {order.isTest && (
          <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={{ background: "#4a3a10", color: "#f0c860" }}>
            🧪 TEST
          </span>
        )}
        {Array.isArray(order.items) && order.items.some((it) => it.source) && (
          <span
            className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap"
            style={{ background: "#2c1c14", color: "#a88f78" }}
            title="Contient des articles saisis par le client (borne à table ou click & collect)"
          >
            📲
          </span>
        )}
        {order.slotForced && (
          <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={{ background: "#4a1c1c", color: "#ff6b6b" }}>
            ⚠️ Créneau forcé
          </span>
        )}
        {showRegisterButton && <RegisterSendButton order={order} />}
        {onEdit && (
          <button onClick={onEdit} className="tap-scale text-xs font-bold rounded-full px-3 py-1 border-2 border-[#3a2b1f] whitespace-nowrap">
            ✏️
          </button>
        )}
      </div>
      <div className="flex items-center gap-2">
        {showTime &&
          (order.slotAllocations && order.slotAllocations.length > 0 ? (
            <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={{ background: "#2c1c14", color: "#E8B23D" }}>
              🕐 {formatSlotAllocations(order.slotAllocations)}
            </span>
          ) : order.scheduledTime ? (
            <span className="text-xs font-bold rounded-full px-3 py-1 whitespace-nowrap" style={{ background: "#2c1c14", color: "#E8B23D" }}>
              🕐 {order.scheduledTime}
            </span>
          ) : null)}
        {onDelete && (
          <button
            onClick={onDelete}
            aria-label="Annuler la commande"
            className="tap-scale w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
            style={{ background: "#4a2020", color: "#e88a8a" }}
          >
            ✕
          </button>
        )}
        <EntryInfoButton createdAt={order.createdAt} enteredBy={order.enteredBy} kind="commande" />
        {expandable && <FullOrderToggleButton open={open} onToggle={() => setOpen((v) => !v)} />}
      </div>
    </div>
    {expandable && open && <FullOrderPanel order={order} />}
    </>
  );
}
