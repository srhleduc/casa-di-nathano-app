"use client";

import { eur, noteIcon } from "@/lib/menu";
import { lineUnitPrice, tableDisplayName, TAKEAWAY_SERVICE_TYPE, isTakeawayLike, isValidPhoneFr } from "@/lib/business";
import { CGV_NO_SHOW_CLAUSE, CGV_DELIVERY_NO_SHOW_CLAUSE } from "@/lib/cgv";
import { LoyaltyLookupButton, LoyaltyLinkedChip } from "./team/LoyaltyAccountPicker";
import { EMAIL_RE } from "@/lib/orderTracking";

const DEFAULT_OPTIONS = ["🍽️ Sur place", "🥡 À emporter"];

export default function CheckoutScreen({
  cart,
  changeQty,
  total,
  pizzaCount,
  serviceType,
  setServiceType,
  tableName,
  setTableName,
  note,
  setNote,
  onBack,
  onConfirm,
  serviceTypeOptions,
  // Sélecteur multi-tables (prise de commande serveuse, sur place uniquement).
  // Absent sur la borne / le click & collect → l'ancien champ texte est conservé.
  tables,
  selectedTableIds,
  toggleTableId,
  otherTableLabel,
  setOtherTableLabel,
  // Table déjà connue (lien client /sat) : affichage figé, pas de saisie.
  fixedTableLabel,
  // Note libre par article (flux équipe uniquement) — `setItemNote(index, value)`.
  // Absent côté client (borne / click & collect).
  setItemNote,
  // Paiement anticipé (flux équipe uniquement) — le client règle dès la prise
  // de commande, une autre personne vient récupérer plus tard. Absent sur la
  // borne client et le click & collect (props non fournies).
  paidUpfront,
  setPaidUpfront,
  // Compte fidélité rattaché à la commande (flux équipe uniquement) — loupe à
  // côté du nom du client (à emporter). Absent côté client : pas de loupe.
  loyaltyCustomer,
  setLoyaltyCustomer,
  // Engagement client (click & collect uniquement) — absent sur la borne/équipe.
  requireCommitment,
  phone,
  setPhone,
  // Bon de réduction rattaché au numéro saisi : { amount } (aperçu ; le serveur déduit réellement).
  voucher,
  email,
  setEmail,
  commitmentAccepted,
  setCommitmentAccepted,
  onOpenCgv,
  // Livraison (click & collect uniquement) : { addressLabel, quote } — le devis
  // est recalculé par TakeawayOrder avec le total du panier. Absent = retrait.
  delivery,
  // Paiement en ligne (Stripe) — absent/false : tout se règle sur place, comme avant.
  // payOnlineForced = livraison : le paiement en ligne est obligatoire.
  payOnlineOffered,
  payOnlineForced,
  payMethod,
  setPayMethod,
  // Précommande (click & collect) : « samedi 20 décembre à 19:30 » — retrait un autre
  // jour, sans créneau four. Absent = commande du jour comme avant.
  preorderLabel,
}) {
  const options = serviceTypeOptions || DEFAULT_OPTIONS;
  const nameOk = !requireCommitment || (tableName || "").trim().length > 0;
  const phoneOk = !requireCommitment || isValidPhoneFr(phone);
  const emailOk = !email || EMAIL_RE.test(email.trim());
  const commitmentOk = !requireCommitment || commitmentAccepted === true;
  const deliveryFee = delivery?.quote?.deliverable ? delivery.quote.fee : 0;
  const deliveryMinOrder = delivery?.quote?.minOrder || 0;
  const deliveryBelowMin = Boolean(delivery) && total < deliveryMinOrder;
  const deliveryOk = !delivery || (delivery.quote?.deliverable === true && !deliveryBelowMin);
  const voucherDiscount = voucher?.amount > 0 ? Math.min(voucher.amount, total) : 0;
  const grandTotal = total - voucherDiscount + deliveryFee;
  const noShowClause = delivery ? CGV_DELIVERY_NO_SHOW_CLAUSE : CGV_NO_SHOW_CLAUSE;
  const canConfirm = cart.length > 0 && nameOk && phoneOk && emailOk && commitmentOk && deliveryOk;
  return (
    <div className="flex-1 flex flex-col px-6 py-6 overflow-y-auto">
      <button onClick={onBack} className="text-[#c9b8a4] text-sm font-semibold mb-6 self-start tap-scale">
        ← Continuer mes achats
      </button>
      <h2 className="display-font text-3xl font-semibold mb-6">{preorderLabel ? "Ma précommande" : "Ma commande"}</h2>
      {preorderLabel && (
        <div className="rounded-xl px-4 py-3 mb-5 text-sm leading-relaxed" style={{ background: "#2c1c14", border: "2px solid #E8B23D" }}>
          <div className="text-xs font-bold uppercase tracking-wide text-[#a88f78]">Retrait</div>
          <div className="font-bold text-base capitalize" style={{ color: "#E8B23D" }}>📅 {preorderLabel}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col gap-3 mb-6">
        {cart.map((i, idx) => (
          <div
            key={i.id + "-" + (i.note || "") + "-" + (i.modifiers || []).map((m) => m.name).join(",") + "-" + idx}
            className="flex flex-col gap-2 rounded-xl border border-[#3a2b1f] bg-[#211712] px-4 py-3"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="font-bold">{i.name}</div>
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
              <div className="flex items-center gap-3">
                <button onClick={() => changeQty(i.id, i.note, i.modifiers, -1, i.itemNote)} className="tap-scale w-9 h-9 rounded-full bg-[#3a2b1f] text-xl font-bold">
                  −
                </button>
                <span className="w-6 text-center font-bold">{i.qty}</span>
                <button onClick={() => changeQty(i.id, i.note, i.modifiers, 1, i.itemNote)} className="tap-scale w-9 h-9 rounded-full bg-[#3a2b1f] text-xl font-bold">
                  +
                </button>
              </div>
            </div>
            {setItemNote && (
              <input
                value={i.itemNote || ""}
                onChange={(e) => setItemNote(idx, e.target.value)}
                placeholder="📝 Note pour ce produit (ex. bien cuite, sans oignon)…"
                className="w-full rounded-lg px-3 py-2 text-sm outline-none"
                style={{ background: "#1a120b", border: "1px solid #3a2b1f", color: "#ff5fa8" }}
              />
            )}
          </div>
        ))}
      </div>

      <div className="mb-6">
        <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Type de commande</div>
        <div className="flex flex-wrap gap-3">
          {options.map((opt) => {
            const isSelected = serviceType === opt;
            return (
              <button
                key={opt}
                onClick={() => setServiceType(opt)}
                className="tap-scale flex-1 min-w-[160px] rounded-xl py-4 px-2 font-bold border-2 flex items-center justify-center gap-2 text-center"
                style={isSelected ? { background: "#C0392B", borderColor: "#C0392B", color: "#fff5ea" } : { background: "#211712", borderColor: "#3a2b1f", color: "#a88f78" }}
              >
                {isSelected && <span>✓</span>}
                {/* En livraison, la commande reste enregistrée comme « à emporter » côté cuisine : seul l'affichage change. */}
                {delivery && isTakeawayLike(opt) ? "🛵 Livraison" : opt}
              </button>
            );
          })}
        </div>
      </div>

      {fixedTableLabel && !isTakeawayLike(serviceType) ? (
        <div className="mb-8">
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Table</div>
          <div
            className="rounded-xl px-4 py-4 text-lg font-bold"
            style={{ background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" }}
          >
            {fixedTableLabel}
          </div>
        </div>
      ) : tables && !isTakeawayLike(serviceType) ? (
        <div className="mb-8">
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Numéro de table</div>
          <div className="flex flex-wrap gap-2 mb-3">
            {tables.map((t) => {
              const on = (selectedTableIds || []).includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => toggleTableId(t.id)}
                  className="tap-scale rounded-full px-4 py-2 font-bold border-2 text-sm"
                  style={on ? { background: "#C0392B", borderColor: "#C0392B", color: "#fff5ea" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
                >
                  {on ? "✓ " : ""}{tableDisplayName(t)}
                </button>
              );
            })}
            {tables.length === 0 && (
              <span className="text-sm text-[#8a7561]">Aucune table enregistrée — utilise le champ ci-dessous.</span>
            )}
          </div>
          <div className="text-xs font-bold text-[#a88f78] uppercase tracking-wide mb-2">Autre / texte libre</div>
          <input
            value={otherTableLabel || ""}
            onChange={(e) => setOtherTableLabel(e.target.value)}
            placeholder="Ex. Terrasse 3, table d'appoint…"
            className="w-full rounded-xl px-4 py-4 text-lg outline-none"
            style={{ background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" }}
          />
        </div>
      ) : (
        <div className="mb-8">
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">
            {!isTakeawayLike(serviceType) ? "Numéro de table" : "Ton nom (pour t'appeler)"}
          </div>
          <div className="flex gap-2">
            <input
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              placeholder={!isTakeawayLike(serviceType) ? "Ex. 12" : "Ex. Julie"}
              className="flex-1 min-w-0 rounded-xl px-4 py-4 text-lg outline-none"
              style={{ background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" }}
            />
            {setLoyaltyCustomer && isTakeawayLike(serviceType) && (
              <LoyaltyLookupButton
                initialTerm={tableName}
                onSelect={(c) => {
                  setLoyaltyCustomer(c);
                  if (!(tableName || "").trim() && c.nom) setTableName(c.nom);
                }}
              />
            )}
          </div>
          {setLoyaltyCustomer && isTakeawayLike(serviceType) && (
            <LoyaltyLinkedChip customer={loyaltyCustomer} onClear={() => setLoyaltyCustomer(null)} />
          )}
        </div>
      )}

      {setLoyaltyCustomer && !isTakeawayLike(serviceType) && (
        <div className="mb-8">
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">⭐ Compte fidélité (facultatif)</div>
          <div className="flex gap-2 items-center">
            <LoyaltyLookupButton onSelect={(c) => setLoyaltyCustomer(c)} />
            {!loyaltyCustomer && <span className="text-sm text-[#8a7561]">Rechercher le compte du client</span>}
          </div>
          <LoyaltyLinkedChip customer={loyaltyCustomer} onClear={() => setLoyaltyCustomer(null)} />
        </div>
      )}

      {requireCommitment && (
        <div className="mb-8">
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Numéro de téléphone</div>
          <p className="text-sm text-[#8a7561] mb-2 leading-relaxed">
            Sert à vous joindre si besoin au sujet de cette commande, et à la rattacher à votre carte de fidélité si vous en avez une. Jamais utilisé pour du démarchage.
          </p>
          <input
            value={phone || ""}
            onChange={(e) => setPhone(e.target.value)}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="Ex. 06 12 34 56 78"
            className="w-full rounded-xl px-4 py-4 text-lg outline-none"
            style={{ background: "#211712", border: `1px solid ${phone && !isValidPhoneFr(phone) ? "#C0392B" : "#3a2b1f"}`, color: "#f5ebdd" }}
          />
          {phone && !isValidPhoneFr(phone) && (
            <p className="text-sm mt-2" style={{ color: "#e88a8a" }}>Numéro invalide — format attendu : 06 12 34 56 78</p>
          )}

          {setEmail && (
            <div className="mt-6">
              <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Email (facultatif)</div>
              <p className="text-sm text-[#8a7561] mb-2 leading-relaxed">
                Pour recevoir une confirmation et suivre l'avancée de votre commande. Utilisé uniquement pour cette commande.
              </p>
              <input
                value={email || ""}
                onChange={(e) => setEmail(e.target.value)}
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="Ex. prenom@exemple.fr"
                className="w-full rounded-xl px-4 py-4 text-lg outline-none"
                style={{ background: "#211712", border: `1px solid ${email && !emailOk ? "#C0392B" : "#3a2b1f"}`, color: "#f5ebdd" }}
              />
              {email && !emailOk && <p className="text-sm mt-2" style={{ color: "#e88a8a" }}>Email invalide.</p>}
            </div>
          )}

          {payOnlineOffered && (
            <div className="mt-5">
              <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Paiement</div>
              {payOnlineForced ? (
                <p className="text-sm text-[#c9b8a4] leading-relaxed">
                  💳 La livraison se règle en ligne, par carte, juste après avoir choisi votre départ.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: "online", label: "En ligne", hint: "Carte, Apple Pay, Google Pay" },
                    { id: "onsite", label: "Sur place", hint: "Au retrait" },
                  ].map((opt) => {
                    const active = payMethod === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPayMethod(opt.id)}
                        className="rounded-2xl px-3 py-3 text-left"
                        style={{ background: active ? "#3a2217" : "#211712", border: `2px solid ${active ? "#C0392B" : "#3a2b1f"}`, color: "#f5ebdd" }}
                      >
                        <div className="font-bold">{opt.label}</div>
                        <div className="text-xs" style={{ color: "#a88f78" }}>{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <label className="flex items-start gap-3 mt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={commitmentAccepted === true}
              onChange={(e) => setCommitmentAccepted(e.target.checked)}
              className="mt-1 w-5 h-5 shrink-0 accent-[#C0392B]"
            />
            <span className="text-sm text-[#c9b8a4] leading-relaxed">
              {delivery
                ? "En validant votre commande, vous vous engagez à être présent et joignable à l'adresse indiquée au moment de la livraison. Toute commande non réceptionnée reste due."
                : "En validant votre commande, vous vous engagez à venir la récupérer sur le créneau choisi. Toute commande non retirée reste due."}
            </span>
          </label>

          <p className="text-sm mt-3">
            <button type="button" onClick={onOpenCgv} className="underline underline-offset-2 font-semibold text-[#E8B23D] tap-scale">
              Conditions générales de vente
            </button>
            <span className="text-[#8a7561]"> — {noShowClause}</span>
          </p>
        </div>
      )}

      {setNote && (
        <div className="mb-8">
          <div className="text-sm font-bold uppercase tracking-wide mb-2" style={{ color: "#ff5fa8" }}>
            📝 Note pour l'équipe (facultatif)
          </div>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ex. Allergie noix, client pressé, anniversaire…"
            rows={2}
            className="w-full rounded-xl px-4 py-3 text-base outline-none resize-none"
            style={{ background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" }}
          />
        </div>
      )}

      {setPaidUpfront && (
        <div className="mb-6">
          <div className="text-sm font-bold text-[#a88f78] uppercase tracking-wide mb-2">Règlement</div>
          <button
            onClick={() => setPaidUpfront(!paidUpfront)}
            className="tap-scale w-full rounded-xl py-4 px-4 font-bold border-2 flex items-center justify-center gap-2 text-center"
            style={paidUpfront ? { background: "#C0392B", borderColor: "#C0392B", color: "#fff5ea" } : { background: "#211712", borderColor: "#3a2b1f", color: "#a88f78" }}
          >
            {paidUpfront ? "✓ " : ""}💰 Déjà réglée par le client
          </button>
          <p className="text-xs text-[#8a7561] mt-2 leading-relaxed">
            À activer si le client paie maintenant et qu'une autre personne vient récupérer la commande.
          </p>
        </div>
      )}

      {delivery && (
        <div className="rounded-xl px-4 py-3 mb-4 text-sm leading-relaxed" style={{ background: "#211712", border: "1px solid #3a2b1f" }}>
          <div className="text-xs font-bold uppercase tracking-wide text-[#a88f78] mb-1">🛵 Livraison à</div>
          <div className="text-[#f5ebdd] mb-2">{delivery.addressLabel}</div>
          <div className="flex items-center justify-between text-[#c9b8a4]">
            <span>Articles</span>
            <span>{eur(total)}</span>
          </div>
          <div className="flex items-center justify-between text-[#c9b8a4]">
            <span>Frais de livraison</span>
            <span>{deliveryFee > 0 ? eur(deliveryFee) : "offerts"}</span>
          </div>
        </div>
      )}
      {deliveryBelowMin && (
        <p className="text-sm mb-4" style={{ color: "#e88a8a" }}>
          Minimum de commande pour la livraison : {eur(deliveryMinOrder)} (il vous manque {eur(deliveryMinOrder - total)}).
        </p>
      )}
      {voucherDiscount > 0 && (
        <div className="rounded-xl px-4 py-3 mb-4 text-sm leading-relaxed" style={{ background: "#1d3a2c", border: "2px solid #3fae7a" }}>
          <div className="font-bold text-base" style={{ color: "#a8e8c8" }}>
            🎁 Un bon de {eur(voucherDiscount)} vous est offert !
          </div>
          <div className="text-[#c9b8a4] mb-2">Il est déduit automatiquement de cette commande.</div>
          <div className="flex items-center justify-between text-[#c9b8a4]">
            <span>Articles</span>
            <span>{eur(total)}</span>
          </div>
          <div className="flex items-center justify-between font-bold" style={{ color: "#a8e8c8" }}>
            <span>Bon offert</span>
            <span>− {eur(voucherDiscount)}</span>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between mb-4">
        <span className="text-xl font-bold">{voucherDiscount > 0 ? "À régler" : "Total"}</span>
        <span className="display-font text-3xl font-bold text-[#E8B23D]">{eur(grandTotal)}</span>
      </div>
      <button onClick={onConfirm} disabled={!canConfirm} className="tap-scale rounded-full py-6 text-2xl font-bold disabled:opacity-40" style={{ background: "#C0392B", color: "#fff5ea" }}>
        {preorderLabel
          ? payOnlineOffered && payMethod === "online"
            ? "Payer ma précommande →"
            : "Valider ma précommande →"
          : pizzaCount > 0 && serviceType === TAKEAWAY_SERVICE_TYPE
            ? "Choisir mon créneau →"
            : "Valider ma commande →"}
      </button>
      {requireCommitment && !canConfirm && cart.length > 0 && (
        <p className="text-center text-sm mt-3" style={{ color: "#e88a8a" }}>
          Renseignez votre nom, un numéro de téléphone valide et cochez l'engagement pour valider.
        </p>
      )}
      <p className="text-center text-[#8a7561] text-sm mt-4">
        {delivery
          ? "Le règlement se fait auprès du livreur, à la livraison."
          : preorderLabel
            ? payOnlineOffered && payMethod === "online"
              ? "Paiement sécurisé par carte juste après validation."
              : "Le règlement se fait en caisse, au retrait."
            : "Le règlement se fait en caisse, après validation."}
      </p>
    </div>
  );
}
