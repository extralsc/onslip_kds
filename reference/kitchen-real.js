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
//  VERKLIG DATA: Hamnmagasinets journallogg (kassa 2) fredag
//  2026-07-03. Köksbongarna körs genom motorn.
// ============================================================
const fs = require("fs");
// Journalexporter läses från ./data/ – lägg kassornas JSON-filer där.
const DATA_DIR = __dirname + "/data";
const filer = fs.existsSync(DATA_DIR)
  ? fs.readdirSync(DATA_DIR).filter((f) => f.endsWith(".json"))
  : [];
if (!filer.length) {
  console.error("Inga journalfiler hittades i ./data/ – lägg kassaexporterna (*.json) där.");
  process.exit(1);
}
const rå = [];
for (const f of filer)
  rå.push(...JSON.parse(fs.readFileSync(DATA_DIR + "/" + f, "utf8")));

function klassa(namn) {
  const n = namn.toLowerCase();
  if (/bruschetta/.test(n))                       return { dish: "bruschetta" };
  if (/(burgare|hot bacon)/.test(n))              return { dish: "burgare" };
  if (/(pizza|bianca|calzone|classico|italiano|salami|capricciosa|margarita|margherita|vesuvio|halloumi|vitlöksbröd)/.test(n))
    return { dish: "pizza" };
  if (/fillet di manzo/.test(n))                  return { dish: "fillet" };
  if (/halstrad lax/.test(n))                     return { dish: "lax" };
  if (/(carbonara|pollo|ravioli|scampi|frutti di mare|bolognese|pasta)/.test(n)) return { dish: "pasta" };
  if (/(carpaccio|sallad|skagen|chevre|ost & chark)/.test(n)) return { dish: "kallratt" };
  if (/(brookie|dadlar|brulée|pannacotta|sorbet|nötter|oliver)/.test(n)) return { dish: "dessert" };
  return null; // dryck/okänt -> baren
}

const dishes = [
  { id: "pizza",    namn: "Pizza",       stationId: "stenugn", tillagningSek: 300, kanBatchas: false, maxBatch: 5 },
  { id: "burgare",  namn: "Burgare",     stationId: "grill",   tillagningSek: 420, kanBatchas: true,  maxBatch: 6 },
  { id: "fillet",   namn: "Fillet",      stationId: "grill",   tillagningSek: 600, kanBatchas: true,  maxBatch: 4 },
  { id: "pasta",    namn: "Pasta",       stationId: "pasta",   tillagningSek: 360, kanBatchas: true,  maxBatch: 4 },
  { id: "lax",      namn: "Halstrad lax", stationId: "grill",  tillagningSek: 480, kanBatchas: true,  maxBatch: 4 },
  { id: "bruschetta", namn: "Bruschetta", stationId: "stenugn", tillagningSek: 240, kanBatchas: true, maxBatch: 4 },
  { id: "kallratt", namn: "Sallad/kall", stationId: "kallkok", tillagningSek: 240, kanBatchas: true,  maxBatch: 6 },
  { id: "dessert",  namn: "Dessert",     stationId: "kallkok", tillagningSek: 180, kanBatchas: true,  maxBatch: 6 },
];
const stations = [
  { id: "stenugn", namn: "Stenugnen",    kapacitet: 4 },  // max 4 pizzor samtidigt
  { id: "grill",   namn: "Stekytan",     kapacitet: 5 },  // plats för 5 burgare
  { id: "pasta",   namn: "Pastastation", kapacitet: 3 },  // max 3 pastor samtidigt
  { id: "kallkok", namn: "Kallköket",    kapacitet: 4 },
];

const T0 = Date.parse("2026-07-03T12:00:00Z"); // = 14:00 svensk tid
const kl = (s) => { const min = Math.round(s/60) + 14*60;
  return `${String(Math.floor(min/60)).padStart(2,"0")}:${String(min%60).padStart(2,"0")}`; };

let itemId = 0;
const bongar = [];
const sedda = new Set(); // dubbelprint-skydd: kök + kopia = EN bong
for (const e of rå) {
  if (e.type !== "order-ticket") continue;
  const t = e["order-ticket"];
  if (t["kitchen-printer"] === "kitchen-printer-3") continue; // baren
  const ms = Date.parse(e.created);
  const signatur = (t.name || "?") + "|" +
    (t.items || []).map((i) => i["product-name"] + ":" + i.quantity).sort().join(",") +
    "|" + Math.floor(ms / 15000); // samma bord+rätter inom 15 s = kopia
  if (sedda.has(signatur)) continue;
  sedda.add(signatur);
  const tid = Math.round((ms - T0) / 1000);
  const oid = "o" + e.id;
  const items = [];
  for (const it of t.items || []) {
    const q = it.quantity || 0;
    if (q <= 0) continue;
    const k = klassa(it["product-name"] || "");
    if (!k) continue;
    for (let i = 0; i < q; i++) items.push({ id: "i" + ++itemId, orderId: oid, dishId: k.dish });
  }
  if (items.length)
    bongar.push({ tid, order: { id: oid, bord: t.name || "?", mottagen: tid, items } });
}

// Förbeställningar: stora bongar inslagna långt före kvällen hålls
// till servering. Bord 50 = Lovisa Ridder 13 pers kl 19:30 enligt
// bokningslistan ("Förb. Maten") -> släpp bongen till köket 19:00.
for (const b of bongar) {
  if (b.order.items.length > 10 && b.tid < 3 * 3600) {
    console.log(`Förbeställning: bord ${b.order.bord}, ${b.order.items.length} rätter ` +
      `inslagen ${kl(b.tid)} -> hålls, släpps till köket 19:00\n`);
    b.tid = 5 * 3600; b.order.mottagen = b.tid;
  }
}
bongar.sort((a, b) => a.tid - b.tid);

let varningar = 0, klocka = 0;
const kockKo = [];
const engine = new KitchenEngine(dishes, stations, {
  maxVantetidSek: 20 * 60, batchFonsterSek: 240, maxGlappSek: 180,
  logg: (rad) => { if (rad.includes("VARNING")) varningar++; },
  onUtrop: (utrop, nu) => {
    for (const it of utrop.items) {
      kockKo.push({ tid: nu + 30, gor: () => engine.paborjad(it.id, klocka) });
      kockKo.push({ tid: nu + 30 + engine.dish(it.dishId).tillagningSek, gor: () => engine.klar(it.id, klocka) });
    }
  },
});

const bucket = new Map();
let maxLast = 0, maxLastKl = 0, bi = 0;
const stationTot = new Map(stations.map((s) => [s.id, 0]));

for (klocka = 0; klocka <= 10 * 3600; klocka += 30) {
  while (bi < bongar.length && bongar[bi].tid <= klocka) {
    const b = bongar[bi++];
    const f = Math.floor(b.tid / 1800) * 1800;
    bucket.set(f, (bucket.get(f) || 0) + b.order.items.length);
    for (const it of b.order.items)
      stationTot.set(engine.dish(it.dishId).stationId, stationTot.get(engine.dish(it.dishId).stationId) + 1);
    engine.nyBong(b.order, klocka);
  }
  for (let i = kockKo.length - 1; i >= 0; i--)
    if (kockKo[i].tid <= klocka) { const h = kockKo.splice(i, 1)[0]; h.gor(); }
  engine.tick(klocka);
  let iArbete = 0;
  for (const o of engine.orders.values())
    for (const it of o.items)
      if (it.status === "utropad" || it.status === "paborjad") iArbete++;
  if (iArbete > maxLast) { maxLast = iArbete; maxLastKl = klocka; }
}

const antalRatter = bongar.reduce((s, b) => s + b.order.items.length, 0);
console.log(`=== VERKLIG FREDAG (kassa 1+2): ${bongar.length} köksbongar, ${antalRatter} rätter ===\n`);
console.log("Köksrätter bongade per 30 min:");
for (const f of [...bucket.keys()].sort((a, b) => a - b)) {
  const n = bucket.get(f);
  console.log(`${kl(f)}-${kl(f + 1800)}  ${"█".repeat(n).padEnd(38)} ${n}`);
}
console.log("\nPer station:", [...stationTot].map(([s, n]) => `${s} ${n}`).join(", "));

const klara = [...engine.orders.values()].filter((o) => o.komplettKl != null);
const ejKlara = [...engine.orders.values()].length - klara.length;
const vt = klara.map((o) => ({ bord: o.bord, v: Math.round(o.komplettKl - o.mottagen), in: o.mottagen }))
                .sort((a, b) => b.v - a.v);
const alla = vt.map((x) => x.v).sort((a, b) => a - b);
console.log(`\nMest att göra:      kl ${kl(maxLastKl)} (${maxLast} rätter igång samtidigt)`);
console.log(`Kompletta bongar:   ${klara.length} av ${bongar.length}${ejKlara ? " (" + ejKlara + " EJ KLARA!)" : ""}`);
console.log(`Snittväntetid:      ${mmss(Math.round(alla.reduce((a,b)=>a+b,0)/alla.length))}   Median: ${mmss(alla[alla.length>>1])}`);
console.log(`Över 20 min:        ${alla.filter((v) => v > 1200).length} bongar`);
console.log(`\nLängsta väntetider (bong -> allt klart):`);
for (const x of vt.slice(0, 5))
  console.log(`  ${mmss(x.v)}  bord ${x.bord}, bongad ${kl(x.in)}`);
console.log(`\nSnabbaste: ${mmss(vt[vt.length - 1].v)} (bord ${vt[vt.length - 1].bord})`);
