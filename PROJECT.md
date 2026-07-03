# KDS – Kitchen Display System med automatisk dirigering

## Vision (en mening)
Ett system som ersätter den mänskliga expeditörens dirigering i restaurangkök:
det tar emot bongar från kassan, räknar ut NÄR varje rätt ska starta så att
varje bords rätter blir klara SAMTIDIGT, batchar smart över bordsgränser,
visar rätt sak på rätt stationsskärm i rätt ögonblick, och larmar när något
är på väg att gå fel.

## Domänbegrepp
- **Bong** = en beställning från ett bord (order med flera rätter/order_items).
- **Station** = ett delkök med egen skärm (stenugn, stekyta, pasta, kallkök).
- **Passet / expeditör** = utlämningen; översiktsvyn där allt samordnas.
- **Måltid** = tidpunkten då HELA bordets mat ska vara klar. Bordet är den
  heliga enheten – alla på bordet får mat samtidigt.
- **Batch** = flera exemplar av samma rätt (även från olika bord) som körs ihop.
- **VÄNTA / KÖR / gång** = servitörskommandon för att hålla och släppa rätter
  (t.ex. varmrätt väntar tills förrätten är serverad).
- **Bordsvakt** = larm när ett öppnat bord saknar matbong för länge.

## Arkitektur
```
Kassa/POS ──webhook──▶ Backend-server ──WebSocket──▶ Stationsskärmar (paddor)
                        ├ API-adapter (normaliserar bongar)      + Passet-vy
                        ├ Schemaläggningsmotor (hjärnan)
                        └ PostgreSQL (allt tillstånd)   ◀──status── (påbörjad/klar)
```
- Skärmarna är DUMMA vyer (webbapp i kioskläge). All logik bor i servern.
- Tappad wifi på en padda = ladda om, hämta nuläget. Inget tillstånd i skärmen.
- Drift på LOKAL server i restaurangen (mini-PC, Docker Compose:
  backend + postgres + caddy). Internet får aldrig vara ett driftkrav.

## Schemaläggningsmotorn (kärnan)
Event-driven total omplanering: VARJE händelse (ny bong, påbörjad, klar,
serverad, klocktick var 10–15 s, kör/vänta-kommando) triggar en full
omräkning av alla aktiva bongar. Ingen inkrementell logik. Med tiotals
bongar tar det millisekunder.

Omplaneringens steg:
1. **Måltid per bord** = klartid för bordets långsammaste kvarvarande rätt.
   Påbörjad rätt: faktiskStart + tillagningstid, dock aldrig i det förflutna
   (så försenade rätter automatiskt skjuter fram hela bordet).
2. **Baklängesräkna starttider**: start = måltid − tillagningstid.
3. **Batchning över bordsgränser**: samma rätt, starter inom batchfönstret
   (konfig, ~4 min), max maxBatch. Batchstart = SENASTE medlemmens start.
   Vakter: (a) deadline – batchen får inte spräcka något bords
   väntetidsbudget; (b) glapp – rätter som redan är igång på bordet kan inte
   försenas; om batchen ger dem > hallerVarmMin väntan på passet: avstå.
   När batch försenar ett bord: synka om bordets övriga rätter.
4. **Stationskapacitet**: varje station = N platser. Fullt vid planerad
   start → skjut fram till första lediga plats. Sortera kön på DEADLINE
   (äldsta bong vinner), inte på insättningsordning.
   4b. Kapacitetsförsening synkar bordets övriga rätter – MEN:
   **LIVENESS-REGELN (viktig, hittad bugg):** lyft ALDRIG en rätt vars
   starttid redan är inne. Annars uppstår evig framflyttning (livelock)
   när ett enskilt bords volym överskrider en stations kapacitet.
   Hellre litet glapp än evig väntan.
5. **Utrop**: rätter med status VÄNTAR vars starttid ≤ nu → status UTROPAD,
   pusha till stationens skärmkanal. Batchmedlemmar ropas ut ihop, med
   bordssplit synlig ("CARBONARA ×4 – bord 12 (2), bord 2 (2)").

Tillståndsmaskin per rätt:
`VÄNTAR → UTROPAD → PÅBÖRJAD → KLAR → SERVERAD` (+ `PARKERAD` för VÄNTA-hold,
+ `MAKULERAD`). Alla övergångar loggas i event_log (append-only).

**Förbeställningar**: bongar med serveringstid i framtiden (eller inslagna
långt i förväg) hålls och släpps in i planeringen ~30 min före måltid.
(Verkligt exempel i referensdatat: 13-sällskap förbeställt kl 14:24 för 19:30.)

## Konfigurationsmodell (se hamnmagasinet-config.json)
Tre lager, uppslag i ordning:
1. `produktUndantag[produktnamn]` – enskilda rätter som avviker.
2. `kategorier[varugrupp]` – kassans varugrupp → station, tidMin, batch,
   maxBatch, hallerVarmMin. Nya produkter ärver automatiskt sin grupp.
3. **Omappad-läget** (fail-safe): okänd produkt får ALDRIG försvinna eller
   stoppa bongen. Routa till fallbackStation med försiktig standardtid,
   gul OMAPPAD-flagga på skärmarna, aldrig batch, logga → att-göra-lista
   i inställningarna. Kökschefen kan mappa mitt i servicen; nästa
   omplanering använder nya mappningen (konfig läses om live, versioneras).

Driftregler i konfig: maxVantetidMin (20), batchFonsterMin (4),
maxGlappMin (3, per rätt via hallerVarmMin), bordsvakt (25/40 min),
rusningsläge (höjt batchfönster vid kö > X rätter).

## Bongtext-kommandon (fritext från kassan)
Bongrader/bongar kan innehålla text. Hantering:
- **Kommandolista i konfig** (synonymer): VÄNTA/HOLD/VB → parkera;
  KÖR/FIRE/GÅR → släpp parkerat; DIREKT/RUSH → hoppa synk, kör genast.
- VÄNTA på hel bong → status PARKERAD: schemaläggs inte, syns i passet-vyn
  som parkerad med Kör-knapp. Släpps av expo-tryck ELLER av senare bong
  "KÖR bord X" från kassan.
- Gångordning: rätter kan taggas gång 1/2 (förrätt/varmrätt). Gång 2
  auto-parkeras och släpps när gång 1 markerats SERVERAD + konfigurerbar
  fördröjning, eller manuellt.
- Parkerade bongar räknas INTE som "ingen matbong" av bordsvakten, men får
  egen påminnelse om parkerad > 45 min ("glömd VÄNTA?").
- All övrig fritext = KOMMENTAR: följer med rätten till skärmen
  (t.ex. "Ej parmesan"), påverkar aldrig routing eller tider.
  Endast exakta konfigurerade nyckelord ändrar beteende – gissa aldrig.
- Minusantal på bongrad = makulering: ta bort rätten ur planeringen, logga.

## Datamodell (PostgreSQL)
```
tables(id, nummer, zon)
orders(id, table_id, mottagen_kl, deadline_kl, serveras_tidigast_kl NULL,
       status, prioritet)
order_items(id, order_id, dish_id, station_id, status, gang,
       planerad_start, planerad_klar, faktisk_start, faktisk_klar,
       batch_id NULL, kommentar)
dishes(id, namn, varugrupp, station_id, tillagning_sek, kan_batchas,
       max_batch, haller_varm_sek, kalla: 'kategori'|'undantag'|'larande')
stations(id, namn, kapacitet, skarm, aktiv)
batches(id, dish_id, gemensam_start, antal)
event_log(id, order_item_id NULL, typ, tidpunkt, data JSONB)  -- append-only
config(id, version, json, andrad_av, andrad_kl)
```
Planerad vs faktisk tid per rätt = grunden för LÄRANDE TIDER: efter varje
service justeras tidsestimat per produkt mot median av faktisk kökstid,
viktat per belastningsnivå. Föreslå ändring, auto-applicera ej.

## Skärmar
**Stationsskärm** (per padda, kan visa 1–2 stationer):
tre sektioner uppifrån och ner – PÅGÅENDE (timer + progress + Klar-knapp),
KÖR NU (markerad, Påbörjad-knapp, batch som en rad med bordssplit,
kommentarer i gult), KOMMANDE (nedtonat, med starttid och ORSAK till
väntan, t.ex. "inväntar bordets pizza"). Pling vid nytt utrop. Stora
tryckytor, max 3 semantiska färger.

**Passet-vy** (expeditören): alla aktiva bongar sorterade på väntetid,
status-chips per rätt, "klart om"-ETA per bord, flaskhalsindikator per
station ("stenugnen +6 min kö"), bordsvaktslarm överst med kvittensknappar
("Beställning på väg" / "Endast dryck"), parkerade bongar med Kör-knapp,
Serverad-knapp per komplett bord.

**Bordsvakt**: lyssnar på "nota öppnad" från kassan. Mjukt larm vid 25 min
utan matbong, skarpt vid 40. Kvittens snoozar. (Verkligt motiv: i
referensdatat satt ett bord 105 min innan bongen slogs in.)

## Integration (Onslip 360 – läxor från verklig journaldata)
- `order-ticket`-poster = bongar. Fält: created (UTC, tz-offset finns),
  order-ticket.name = bordsnummer, items[] med product-name, product-group,
  quantity (kan vara negativ = makulering), comment.
- **Dubbelprint**: samma bong kan förekomma som TVÅ journalsposter till
  olika köksskrivare (kök + kopia) med ms-skillnad i created. Dedupe på
  (bord + rätter + created inom 15 s). I skarp drift: konsumera via API,
  inte journal.
- `kitchen-printer-3` = baren (dryck) → utanför köksplaneringen.
- `tab`-poster = nota-utskrifter; namnet innehåller bord + öppningstid
  ("58 - 18:39:30"). Skarp bordsvakt ska använda API:ts nota-öppnad-händelse.

## Icke-förhandlingsbart
1. En bong får ALDRIG försvinna – fail-safe före elegans, i varje lager.
2. Liveness före perfekt synk (se liveness-regeln i steg 4b).
3. Skärmar tillståndslösa; servern äger sanningen; Postgres överlever krasch.
4. Drift utan internet. Lokalt nät räcker.
5. Endast konfigurerade nyckelord tolkas som kommandon; fritext = kommentar.
6. Motorn vet inget om pizza – ALLT domänspecifikt kommer från konfig.

## Referensfiler i repot
- `kitchen-engine.js` – körbar referensimplementation av motorn + demo
  (batchning, vakter, kapacitet). Porta logiken, behåll semantiken.
- `hamnmagasinet-config.json` – verklig konfiguration för pilotrestaurangen.
- `kitchen-real.js` – simulering mot verklig journaldata; gör om till
  REGRESSIONSTEST: motorn körd på fredagsdatat ska ge alla bongar kompletta,
  snitt ~9:30, max ~21 min, 0 livelocks.

## MVP-trappa (bygg i denna ordning, varje steg körbart i skarp drift)
1. **Dum KDS**: ta emot bongar (API/webhook), routa till rätt stationsskärm
   direkt, Påbörjad/Klar-knappar, passet-vy, Postgres, WebSockets.
2. **Baklängesplanering**: tider per kategori, måltid per bord, utrop vid
   starttid i stället för direkt.
3. **Omplanering**: reagera på klar/försenad, synka om bordet, bordsvakt.
4. **Batchning + kapacitet**: batchfönster, vakter, stationsplatser,
   VÄNTA/KÖR-kommandon, förbeställningar.
5. **Lärande tider + statistik**: kökstider per rätt/belastning,
   kvällsrapport (topptimme, väntetider, flaskhals), quotad väntetid till POS.

Teknik: Node.js (Fastify + Socket.IO) eller motsvarande, PostgreSQL,
React/Svelte för skärmarna, Docker Compose. Skriv tester för motorn först –
den är ren funktion (tillstånd + händelse → nytt tillstånd + utrop).
