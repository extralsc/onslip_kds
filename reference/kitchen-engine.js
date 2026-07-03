// ============================================================
//  kitchen-engine.js
//  Kärnlogiken i ett KDS (Kitchen Display System):
//  schemaläggning, batchning, kapacitet och omplanering.
//
//  Kör demon:   node kitchen-engine.js
//
//  Principen: VARJE händelse (ny bong, påbörjad, klar, klocktick)
//  triggar en total omplanering av alla aktiva bongar. Med tiotals
//  aktiva bongar tar det mikrosekunder – enkelhet vinner.
// ============================================================

// ---------- Hjälp ----------
const mmss = (s0) => { const s = Math.round(s0); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
let batchRaknare = 0;

// ============================================================
//  MOTORN
// ============================================================
class KitchenEngine {
  /**
   * @param dishes   katalog: { id, namn, stationId, tillagningSek, kanBatchas, maxBatch }
   * @param stations { id, namn, kapacitet }  (kapacitet = samtidiga rätter)
   * @param opts     { maxVantetidSek, batchFonsterSek, onUtrop(utrop, tid), logg(rad) }
   */
  constructor(dishes, stations, opts) {
    this.dishes = new Map(dishes.map((d) => [d.id, d]));
    this.stations = new Map(stations.map((s) => [s.id, s]));
    this.opts = opts;
    this.orders = new Map(); // orderId -> order
    this.loggadeBatchar = new Set(); // för att bara logga NYA batchbeslut
    this.loggadeVarningar = new Set();
  }

  dish(id) { return this.dishes.get(id); }

  // ---------- HÄNDELSER IN ----------
  // Allt som händer i världen kommer in här. Varje händelse
  // muterar tillståndet och avslutas med en full omplanering.

  nyBong(order, nu) {
    order.deadline = order.mottagen + this.opts.maxVantetidSek;
    for (const it of order.items) {
      it.status = "vantar";
      it.planeradStart = null;
      it.faktiskStart = null;
      it.faktiskKlar = null;
      it.batchId = null;
    }
    this.orders.set(order.id, order);
    this.opts.logg(`${mmss(nu)}  BONG IN   bord ${order.bord}: ` +
      order.items.map((i) => this.dish(i.dishId).namn).join(", "));
    this.replan(nu);
  }

  paborjad(itemId, nu) {
    const it = this.hittaItem(itemId);
    it.status = "paborjad";
    it.faktiskStart = nu;
    this.replan(nu);
  }

  klar(itemId, nu) {
    const it = this.hittaItem(itemId);
    it.status = "klar";
    it.faktiskKlar = nu;
    const o = this.orders.get(it.orderId);
    this.opts.logg(`${mmss(nu)}  KLAR      ${this.dish(it.dishId).namn} (bord ${o.bord})`);

    // Är hela bordet klart? -> signal till passet/expeditören
    if (o.items.every((i) => i.status === "klar" || i.status === "serverad")) {
      o.komplettKl = nu;
      this.opts.logg(`${mmss(nu)}  >> BORD ${o.bord} KOMPLETT – servera! ` +
        `(väntetid ${mmss(nu - o.mottagen)})`);
      o.items.forEach((i) => (i.status = "serverad"));
    }
    this.replan(nu);
  }

  tick(nu) { this.replan(nu); } // klockan i sig är en händelse

  hittaItem(itemId) {
    for (const o of this.orders.values())
      for (const it of o.items) if (it.id === itemId) return it;
    throw new Error("okänt item " + itemId);
  }

  // ============================================================
  //  OMPLANERINGEN – hjärtat. Fem steg, körs vid varje händelse.
  // ============================================================
  replan(nu) {
    const aktiva = [...this.orders.values()]
      .filter((o) => o.items.some((i) => i.status !== "serverad"));

    // ---- Steg 1: måltid per bord --------------------------------
    // Måltiden styrs av den rätt som blir klar SIST:
    //  - påbörjad rätt: faktisk start + tillagningstid
    //    (men aldrig i det förflutna – försenade rätter skjuter
    //     automatiskt fram hela bordet)
    //  - ej startad rätt: tidigast nu + tillagningstid
    const maltid = new Map();
    for (const o of aktiva) {
      let m = nu;
      for (const it of o.items) {
        if (it.status === "klar" || it.status === "serverad") continue;
        const t = this.dish(it.dishId).tillagningSek;
        if (it.status === "paborjad") {
          m = Math.max(m, Math.max(it.faktiskStart + t, nu + 30));
        } else {
          m = Math.max(m, nu + t);
        }
      }
      maltid.set(o.id, m);
    }

    // ---- Steg 2: baklängesräkna starttider ----------------------
    // Alla ej startade rätter får start = bordets måltid - tillagning,
    // så att allt på bordet blir klart samtidigt.
    const pending = [];
    for (const o of aktiva)
      for (const it of o.items)
        if (it.status === "vantar" || it.status === "utropad") {
          it.planeradStart = maltid.get(o.id) - this.dish(it.dishId).tillagningSek;
          it.batchId = null;
          pending.push(it);
        }

    // ---- Steg 3: batchning över bordsgränser --------------------
    this.batcha(pending, maltid, nu);

    // ---- Steg 4: stationskapacitet ------------------------------
    this.kapacitetsjustera(pending, maltid, nu);

    // ---- Steg 4b: kapacitetsförsening synkar bordet -------------
    this.synkaEfterKapacitet(pending, maltid, nu);

    // ---- Steg 5: ropa ut det som ska starta NU ------------------
    this.ropaUt(pending, nu);
  }

  // ------------------------------------------------------------
  //  Steg 3: BATCHNING
  //  Samma rätt, starttider inom batchfönstret, inom maxBatch
  //  -> kör ihop. Batchens start = den SENASTE medlemmens start
  //  (vi försenar hellre lite än serverar kallt). Om förseningen
  //  spräcker ett bords deadline åker den medlemmen ur batchen.
  //  När en batch försenar ett bord synkas bordets ÖVRIGA rätter
  //  om, så att hela bordet fortfarande landar samtidigt.
  // ------------------------------------------------------------
  batcha(pending, maltid, nu) {
    const perRatt = new Map();
    for (const it of pending) {
      const d = this.dish(it.dishId);
      if (!d.kanBatchas || it.status === "utropad") continue; // redan på skärm -> rör ej
      if (!perRatt.has(it.dishId)) perRatt.set(it.dishId, []);
      perRatt.get(it.dishId).push(it);
    }

    for (const [dishId, items] of perRatt) {
      const d = this.dish(dishId);
      items.sort((a, b) => a.planeradStart - b.planeradStart);

      let grupp = [];
      const stangGrupp = () => {
        if (grupp.length >= 2) this.bildaBatch(grupp, d, maltid, nu);
        grupp = [];
      };

      for (const it of items) {
        const passar =
          grupp.length > 0 &&
          it.planeradStart - grupp[0].planeradStart <= this.opts.batchFonsterSek &&
          grupp.length < d.maxBatch;
        if (grupp.length === 0 || passar) grupp.push(it);
        else { stangGrupp(); grupp = [it]; }
      }
      stangGrupp();
    }
  }

  bildaBatch(grupp, dish, maltid, nu) {
    const batchStart = Math.max(...grupp.map((i) => i.planeradStart));
    const medlemmar = [];

    for (const it of grupp) {
      const o = this.orders.get(it.orderId);
      const nyMaltid = Math.max(maltid.get(o.id), batchStart + dish.tillagningSek);
      // Deadline-vakt: spräcker batchningen bordets väntetidsbudget?
      if (nyMaltid > o.deadline) continue; // kör den separat i stället
      // Glapp-vakt: rätter på bordet som REDAN är igång går inte att
      // försena. Skulle batchen ge dem för lång väntan på passet -> avstå.
      let glappOk = true;
      for (const syskon of o.items) {
        if (syskon.status === "paborjad" || syskon.status === "klar") {
          const klarVid = syskon.status === "klar"
            ? syskon.faktiskKlar
            : syskon.faktiskStart + this.dish(syskon.dishId).tillagningSek;
          if (nyMaltid - klarVid > this.opts.maxGlappSek) { glappOk = false; break; }
        }
      }
      if (!glappOk) continue;
      medlemmar.push({ it, o, nyMaltid });
    }
    if (medlemmar.length < 2) return;

    const batchId = "B" + ++batchRaknare;
    for (const { it, o, nyMaltid } of medlemmar) {
      it.batchId = batchId;
      it.planeradStart = batchStart;

      // Bordets måltid flyttades? -> synka om bordets ÖVRIGA rätter
      if (nyMaltid > maltid.get(o.id)) {
        maltid.set(o.id, nyMaltid);
        for (const syskon of o.items) {
          if (syskon === it || syskon.batchId) continue;
          if (syskon.status === "vantar" || syskon.status === "utropad") {
            syskon.planeradStart = nyMaltid - this.dish(syskon.dishId).tillagningSek;
          }
        }
      }
    }
    // Logga bara när batchbeslutet är NYTT (annars spammar varje omplanering)
    const signatur = dish.id + "|" + medlemmar.map((m) => m.it.id).sort().join(",") + "|" + batchStart;
    if (!this.loggadeBatchar.has(signatur)) {
      this.loggadeBatchar.add(signatur);
      const bord = [...new Set(medlemmar.map((m) => m.o.bord))].join(", ");
      this.opts.logg(`${mmss(nu)}  BATCH     ${dish.namn} x${medlemmar.length} ` +
        `(bord ${bord}) -> gemensam start ${mmss(batchStart)}`);
    }
  }

  // ------------------------------------------------------------
  //  Steg 4: STATIONSKAPACITET
  //  Enkel girig modell: varje station har N "platser".
  //  Rätter (sorterade på starttid) tar en plats under sin
  //  tillagningstid. Är alla platser upptagna vid planerad start
  //  skjuts starten till första lediga plats – och då skjuts hela
  //  bordets måltid + syskonrätter fram i nästa omplanering.
  // ------------------------------------------------------------
  kapacitetsjustera(pending, maltid, nu) {
    for (const [stationId, station] of this.stations) {
      // Platser som redan är upptagna av PÅGÅENDE rätter
      const platser = [];
      for (const o of this.orders.values())
        for (const it of o.items)
          if (it.status === "paborjad" && this.dish(it.dishId).stationId === stationId)
            platser.push(it.faktiskStart + this.dish(it.dishId).tillagningSek);
      while (platser.length < station.kapacitet) platser.push(0); // lediga
      platser.sort((a, b) => a - b);

      const har = pending
        .filter((i) => this.dish(i.dishId).stationId === stationId)
        .sort((a, b) => a.planeradStart - b.planeradStart);

      for (const it of har) {
        const t = this.dish(it.dishId).tillagningSek;
        platser.sort((a, b) => a - b);
        const ledigFran = platser[0];
        const start = Math.max(it.planeradStart, ledigFran);
        if (start > it.planeradStart) {
          it.planeradStart = start; // kön tvingar fram försening
          const o = this.orders.get(it.orderId);
          if (start + t > o.deadline && !this.loggadeVarningar.has(it.id)) {
            this.loggadeVarningar.add(it.id);
            this.opts.logg(`${mmss(nu)}  VARNING   bord ${o.bord}: ` +
              `${this.dish(it.dishId).namn} riskerar spräcka deadline (${station.namn} full)`);
          }
        }
        platser[0] = start + t; // platsen upptagen till rätten är klar
      }
    }
  }

  // ------------------------------------------------------------
  //  Steg 4b: KAPACITETSFÖRSENING SYNKAR BORDET
  //  Om kön på en station sköt fram en rätt måste bordets övriga
  //  rätter vänta in den – annars serveras bordet i osynk.
  //  (Batchade rätter rörs ej: deras start delas med andra bord.)
  // ------------------------------------------------------------
  synkaEfterKapacitet(pending, maltid, nu) {
    const perOrder = new Map();
    for (const it of pending) {
      if (!perOrder.has(it.orderId)) perOrder.set(it.orderId, []);
      perOrder.get(it.orderId).push(it);
    }
    for (const [orderId, items] of perOrder) {
      let m = maltid.get(orderId);
      for (const it of items)
        m = Math.max(m, it.planeradStart + this.dish(it.dishId).tillagningSek);
      if (m > maltid.get(orderId)) {
        maltid.set(orderId, m);
        for (const it of items) {
          // VIKTIGT (liveness): lyft aldrig en rätt vars start är inne.
          // Annars kan bordet skjutas framåt i evighet utan att något
          // någonsin startar, om bordets egen volym överskrider en
          // stations kapacitet. Hellre litet glapp än evig väntan.
          if (it.status === "vantar" && !it.batchId && it.planeradStart > nu) {
            it.planeradStart = Math.max(it.planeradStart, m - this.dish(it.dishId).tillagningSek);
          }
        }
      }
    }
  }

  // ------------------------------------------------------------
  //  Steg 5: UTROP – skicka till stationsskärmarna
  //  Rätter med status "vantar" vars starttid är inne blir
  //  "utropad". Batchmedlemmar ropas ut tillsammans.
  //  (I skarpt läge: WebSocket-push till rätt stations kanal.)
  // ------------------------------------------------------------
  ropaUt(pending, nu) {
    const attRopa = pending.filter((i) => i.status === "vantar" && i.planeradStart <= nu);
    const grupper = new Map(); // station + batch -> items
    for (const it of attRopa) {
      const nyckel = this.dish(it.dishId).stationId + "|" + (it.batchId ?? it.id);
      if (!grupper.has(nyckel)) grupper.set(nyckel, []);
      grupper.get(nyckel).push(it);
    }
    for (const [nyckel, items] of grupper) {
      items.forEach((i) => (i.status = "utropad"));
      const stationId = nyckel.split("|")[0];
      this.opts.onUtrop(
        { stationId, batchId: items[0].batchId, items },
        nu
      );
    }
  }
}

// ============================================================
//  DEMO / SIMULERING
//  Scenariot från vår diskussion: tre bord med carbonara,
//  pizza och sallad – batchning och synkning i praktiken.
// ============================================================

const dishes = [
  { id: "carbonara", namn: "Carbonara",      stationId: "pasta",   tillagningSek: 360, kanBatchas: true,  maxBatch: 4 },
  { id: "pollo",     namn: "Pasta pollo",    stationId: "pasta",   tillagningSek: 360, kanBatchas: true,  maxBatch: 4 },
  { id: "pizza_ox",  namn: "Pizza oxfilé",   stationId: "pizza",   tillagningSek: 480, kanBatchas: false, maxBatch: 6 },
  { id: "pizza_kyc", namn: "Pizza kyckling", stationId: "pizza",   tillagningSek: 480, kanBatchas: false, maxBatch: 6 },
  { id: "sallad",    namn: "Sallad",         stationId: "kallkok", tillagningSek: 180, kanBatchas: true,  maxBatch: 6 },
];
const stations = [
  { id: "pizza",   namn: "Pizzaugnen",   kapacitet: 6 },
  { id: "pasta",   namn: "Pastastation", kapacitet: 5 },
  { id: "kallkok", namn: "Kallköket",    kapacitet: 4 },
];

const stationsNamn = new Map(stations.map((s) => [s.id, s.namn]));
const bordAv = (engine, it) => engine.orders.get(it.orderId).bord;

const engine = new KitchenEngine(dishes, stations, {
  maxVantetidSek: 20 * 60,   // ingen bong får ta mer än 20 min
  batchFonsterSek: 240,      // batcha om starter ligger inom 4 min
  maxGlappSek: 180,          // max glapp mot redan startade rätter på bordet
  logg: (rad) => console.log(rad),
  onUtrop: (utrop, nu) => {
    const beskrivning = utrop.items
      .map((i) => `${engine.dish(i.dishId).namn} (bord ${bordAv(engine, i)})`)
      .join(" + ");
    const tag = utrop.batchId ? `  [${utrop.batchId}]` : "";
    console.log(`${mmss(nu)}  UTROP     ${stationsNamn.get(utrop.stationId)}: ${beskrivning}${tag}`);
    // Simulerad kock: startar 30 s efter utrop, klar efter tillagningstiden
    for (const it of utrop.items) {
      kockKo.push({ tid: nu + 30, gor: () => engine.paborjad(it.id, klocka) });
      kockKo.push({ tid: nu + 30 + engine.dish(it.dishId).tillagningSek, gor: () => engine.klar(it.id, klocka) });
    }
  },
});

// Enkel händelsekö som spelar upp kvällen
let klocka = 0;
const kockKo = [];
let itemId = 0;
const item = (orderId, dishId) => ({ id: "i" + ++itemId, orderId, dishId });

const bongar = [
  { tid: 0,   order: { id: "o1", bord: "12", mottagen: 0,   items: [item("o1", "carbonara"), item("o1", "carbonara"), item("o1", "pizza_ox")] } },
  { tid: 60,  order: { id: "o2", bord: "11", mottagen: 60,  items: [item("o2", "pollo"), item("o2", "sallad")] } },
  { tid: 120, order: { id: "o3", bord: "2",  mottagen: 120, items: [item("o3", "carbonara"), item("o3", "carbonara"), item("o3", "pizza_kyc"), item("o3", "pizza_kyc")] } },
];

console.log("=== Simulering: kvällens första tre bongar ===\n");
for (klocka = 0; klocka <= 30 * 60; klocka += 30) {
  for (const b of bongar) if (b.tid === klocka) engine.nyBong(b.order, klocka);
  for (let i = kockKo.length - 1; i >= 0; i--) {
    if (kockKo[i].tid <= klocka) { const h = kockKo.splice(i, 1)[0]; h.gor(); }
  }
  engine.tick(klocka);
  const kvar = [...engine.orders.values()].some((o) => o.items.some((i) => i.status !== "serverad"));
  if (!kvar && klocka > 120) break;
}
console.log("\n=== Simulering klar ===");
