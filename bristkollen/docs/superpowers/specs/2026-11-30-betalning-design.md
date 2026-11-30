# Betalning med garanti – design

Datum: 2026-11-30. Godkänd av ägaren i samtal samma dag (del 1–5).

Halvhyra.se börjar ta betalt för ärenden. Kunden skickar in sitt ärende gratis. Ägaren granskar det och skickar en
betalningslänk med ett pris som bygger på den uppskattade nedsättningen. När kunden har betalat går anmälan till
hyresvärden. När bristen är åtgärdad, eller senast efter 45 dagar, skickar vi ett krav på hyresnedsättning i kundens
namn. Säger hyresvärden nej, eller kommer inget ja inom 60 dagar, får kunden tillbaka pengarna.

Bygger vidare på [Vi sköter ärendet](2026-11-27-vi-skoter-arendet-design.md). Allt där gäller om inget annat står här.

## Ägarens beslut

| Fråga | Beslut |
| --- | --- |
| Lyckat ärende | Hyresvärden går skriftligt med på sänkt hyra. |
| Pris | Ägaren sätter priset per ärende. Sajten föreslår 50 % av en månads uppskattade nedsättning, lägst 195 kr. |
| Garanti | Hela priset tillbaka vid nej, eller om inget ja kommit inom 60 dagar från att kravet skickats. |
| Mellanskillnad | Blir den beviljade nedsättningen lägre än priset betalas mellanskillnaden tillbaka. |
| Betalning | Egen sida /betala och Stripe Checkout. Återbetalningar sker automatiskt via Stripe. |
| Betalningstid | 14 dagar. En påminnelse dag 7. Obetalt ärende stängs dag 14 utan att något skickas. |
| Kravet | Tas fram när bristen är åtgärdad, när kunden ber om det, eller senast 45 dagar efter anmälan. Ägaren granskar alltid kravbrevet innan det skickas. |
| Ångerrätt | Ånger inom 14 dagar från betalningen ger hela beloppet tillbaka. |
| Stripe-konto | Ägarens befintliga konto. Kontoutdraget visar kontots namn plus "HALVHYRA". |
| Drift | Cloudflare Workers (flyttat 2026-11-30, eftersom Vercels gratisplan inte får användas kommersiellt). |

## Ärendet steg för steg

1. **Kunden fyller i /anmal** som i dag, med ett nytt obligatoriskt fält: **månadshyra** (hela kronor, 1–100 000).
   Uppdragstexten ändras (se Texter). Sidan säger före formuläret: *"Det kostar inget att skicka in. Godkänner vi
   ärendet får du ett pris, från 195 kr, med pengarna tillbaka om hyresvärden inte går med på sänkt hyra. Du
   bestämmer själv om du vill betala."*
2. **Kunden bekräftar** via mejllänken, som i dag. Ärendet går till granskning.
3. **Ägaren granskar** på /granska. Sidan visar dessutom:
   - uppskattad nedsättning per månad (spann från kalkylatorn),
   - prisförslaget (se Prisförslag), förifyllt i ett beloppsfält (195–5 000 kr),
   - knapparna **Skicka betalningslänk** och **Avvisa**.
4. **Kunden får betalningslänken** i ett mejl: pris, vad priset bygger på, garantin, sista betalningsdag och raden
   *"Hyran kan sänkas från den dag hyresvärden får anmälan, så betala gärna snart."*
5. **Kunden betalar** på /betala → Stripe Checkout. När Stripe bekräftar betalningen skickas anmälan till hyresvärden,
   och kunden får mejlet "skickad" med kvitto. Därefter fortsätter ärendet som i dag (påminnelser dag 7 och 14,
   svar, frågor till kunden).
6. **Betalar kunden inte:** påminnelse dag 7, ärendet stängs dag 14 (status `obetald`). Inget skickas till hyresvärden.
7. **Kravet tas fram** i det första av dessa lägen:
   - kunden säger att bristen är åtgärdad (ärendesidan eller frågan dag 14/30),
   - kunden trycker **Kräv nedsättning för tiden hittills** på ärendesidan,
   - 45 dagar har gått sedan anmälan skickades (kravet gäller tiden fram till dess).

   Kravbrevet går till ägaren för granskning (mejl + /granska). Ägaren väljer belopp inom spannet och trycker
   **Skicka krav**. Kravet skickas från ärendets adress med kopia till kunden. Kunden får mejlet "kravSkickat".
8. **Utfallet.** Ägaren markerar **Ja, X kr** eller **Nej** på /granska. Det går när som helst efter betalningen, även
   innan kravet har skickats. Ett krav som väntar på granskning skickas då inte, och påminnelserna om det upphör.
   - Nej → hela beloppet återbetalas. Kunden får mejlet "utfallNej" med hyresnämnden som nästa steg.
   - Ja med X lägre än betalt belopp → mellanskillnaden återbetalas. Kunden får "utfallJa" (+ "aterbetalning").
   - Ja med X minst lika med betalt belopp → kunden får "utfallJa".
9. **Garantitiden.** 60 dagar efter att kravet skickats. Dag 53 får ägaren ett varningsmejl. Är inget utfall markerat
   dag 60 sätts utfallet till `utgatt` och hela beloppet återbetalas.
10. **Betala tillbaka allt.** Ägaren har en knapp på /granska för ånger och misstag. Den återbetalar det som återstår
    och stänger ärendet (status `avbruten`). Kunden ångrar sig genom att svara på något av våra mejl eller skriva till
    kontaktadressen. Ägaren trycker då på knappen.

## Prisförslag

`prisforslag(brist, temperatur, manadshyra)`:

- Procentspannet tas från kalkylatorns tabell (samma rad som `valjRad`).
- Förslag = månadshyra × (min + max) / 2 / 100 × 0,5, avrundat **nedåt** till tiotal kronor.
- Lägst 195 kr, högst 5 000 kr.
- Brister som räknas på yta (vattenskada) och kyla på 20 °C eller mer saknar spann i ärendet. Då föreslås 195 kr och
  sidan säger "Inget förslag – sätt priset själv".

Exempel: störande buller (10–35 %), hyra 8 000 kr → 8 000 × 22,5 % × 0,5 = 900 kr.

## Kravets belopp

- Spannet räknas med `raknaUt` i `src/lib/kalkylator.ts`: anmälningsdag = `skickadDatum`, slutdag = åtgärdsdatum eller
  dagen då kravet togs fram, månadshyra och temperatur från ärendet.
- Beloppsfältet är förifyllt med spannets högsta värde och tillåter bara värden inom spannet.
- Saknas spann (yta, eller kyla på 20 °C eller mer) skriver ägaren ett belopp mellan 1 kr och hela hyran för perioden
  (månadshyra × dagar ÷ 30).
- Ett krav per ärende.

## Statusar

`vantar_bekraftelse` → `vantar_granskning` → `vantar_betalning` → `skickad` → `besvarad` → `atgardad`

Nya statusar:

- `vantar_betalning`: priset är satt och länken skickad. Väntar på Stripe.
- `obetald`: stängt efter 14 dagar utan betalning. Inga utskick.
- `avbruten`: ägaren har betalat tillbaka allt. Inga utskick, ingen textruta, inget krav.

Ändrad betydelse för betalda ärenden: `atgardad` betyder att bristen är åtgärdad, inte att ärendet är stängt. Kravet,
hyresvärdens svar och kundens svar på frågor (`kundenSvarade`) fortsätter tills utfallet är markerat. Obetalda ärenden
(betalning av) fungerar som i dag.

Kravet och utfallet ligger i egna fält, inte i statusen:

- `kravStatus`: `null` | `vantar_granskning` | `skickat`
- `utfall`: `null` | `ja` | `nej` | `utgatt`

Nya händelser i `nastaSteg`:

| Händelse | Tillåten när | Resultat |
| --- | --- | --- |
| `prisSatt { pris, idag }` | `vantar_granskning`, betalning på | `vantar_betalning`, `betalaSenast = idag + 14`; mejl "betalningslank" |
| `betald` | `vantar_betalning` eller `obetald`, betalning registrerad | `skickad` + `skickaAnmalan` (måste lyckas) + mejl "skickad" |
| `kravBegart { idag, orsak }` | betald, `kravStatus = null`, `utfall = null`, inte `avbruten` | `kravStatus = vantar_granskning`, spann sparas; `mejlaGranskareKrav` |
| `kravGodkant { belopp, idag }` | `kravStatus = vantar_granskning`, belopp inom tillåtna gränser | `kravStatus = skickat`, `garantiSlut = idag + 60`; `skickaKrav` (måste lyckas) + mejl "kravSkickat" |
| `utfallMarkerat { ja \| nej, belopp }` | betald, `utfall = null`, inte `avbruten` | `utfall` sparas; `aterbetala` vid behov + mejl "utfallJa"/"utfallNej" |
| `allaPengarTillbaka` | betald, inte `avbruten` | `avbruten`; `aterbetala(återstående, "manuell")` + mejl "aterbetalning" |

`kundenAtgardad` tar inte längre emot månadshyra. Den kommer från /anmal. Om ärendet är betalt ger den dessutom
`kravBegart`.

Nytt i `dagligKontroll`:

- `vantar_betalning`, dag 7 efter `prisSatt` och ingen påminnelse skickad → mejl "betalningPaminnelse".
- `vantar_betalning` och `idag > betalaSenast` → `obetald`, mejl "obetaldStangd".
- Betald men inte skickad (status `vantar_betalning`/`obetald` med `betald` satt) → `betald` igen (nytt försök).
- Betald, `kravStatus = null`, `utfall = null`, status `skickad`/`besvarad`, 45 dagar efter `skickadDatum` → `kravBegart`.
- `kravStatus = vantar_granskning`, `utfall = null`, var 7:e dag efter `kravBegart` → nytt mejl "kravAttGranska" till
  ägaren. Garantitiden börjar först när kravet skickas, så ett krav får inte bli liggande.
- `kravStatus = skickat`, `utfall = null`, `idag >= garantiSlut - 7` och inte varnad → mejl till ägaren "garantiVarning".
- `kravStatus = skickat`, `utfall = null`, `idag >= garantiSlut` → `utfall = utgatt`, `aterbetala(allt, "utgatt")`.
- Återbetalningar med status `misslyckad` försöks igen med samma idempotensnyckel.

Kundfrågorna dag 14 och 30 och påminnelserna till hyresvärden räknas från `skickadDatum`, som i dag.

## Återbetalningar

- Belopp räknas alltid på servern: `min(begärt, betalt − redan återbetalt)`. Aldrig från webbläsaren.
- Orsaker: `nej`, `utgatt`, `mellanskillnad`, `manuell`, `dubbel`.
- Varje återbetalning sparas först som rad i `halvhyra_betalning` (status `vantar`) och skickas sedan till Stripe med
  idempotensnyckeln `aterbetalning-<radens id>`. Lyckas det → `klar`, och kunden får mejlet "aterbetalning". Misslyckas
  det → `misslyckad`, ägaren får mejlet "aterbetalningMisslyckades", och den dagliga körningen försöker igen.
- **Dubbel betalning:** kommer en andra betalning till ett ärende som redan är betalt återbetalas den direkt (`dubbel`).
- **Åtgärdat samma dag som anmälan:** då finns ingen period att kräva nedsättning för (0 dagar). Ägaren avgör
  alltid (ägarens beslut 2026-11-30 – kunden anger datumet själv och skulle annars kunna utlösa en återbetalning):
  kravet hamnar hos ägaren med texten "Perioden är för kort för ett krav", påminnelse varje vecka, och ägaren trycker
  Betala tillbaka allt eller markerar hyresvärdens besked. Kunden får mejlet "atgardadSammaDag" (vi går igenom
  ärendet). Kunden kan begära krav för tiden hittills först dagen efter anmälan. Priset kan bara sättas när
  månadshyran finns.
- **Aldrig två gånger:** varje sorts återbetalning (utom för dubbelbetalningar) kan bara göras en gång per ärende –
  ett unikt index i databasen spärrar dubbelklick och samtidiga anrop. En dubbelbetalning återbetalas bara en gång
  per betalning hos Stripe, och bara en betalning per ärende räknas som ärendets egen (också unika index). Återbetalningen
  görs innan beskedet sparas, så att den aldrig kan utebli. Ett nytt försök skickar bara rader som misslyckats, och först
  efter en sökning hos Stripe; rader som väntar kan vara på väg i ett annat anrop och tas av nattjobbet när de legat still.
- **Betalning efter stängning:** kunden kan ha startat en betalning innan ärendet stängdes som `obetald` (en
  Stripe-session lever högst 24 timmar). Den godtas, och anmälan skickas.
- Stripe behåller sin avgift vid återbetalning. Ägaren är informerad om det.

## Stripe

- Inget SDK. Två anrop med `fetch` mot Stripes REST-API (skapa Checkout Session, skapa återbetalning) med fast
  `Stripe-Version`. Webhook-signaturen kontrolleras med Web Crypto (HMAC-SHA256 av `t.payload`, högst 5 minuter gammal,
  jämförelse i konstant tid). Fungerar likadant i Node och i workerd.
- **Checkout Session** skapas först när kunden trycker Betala på /betala, aldrig i förväg (sessioner lever högst 24
  timmar, länken gäller 14 dagar):
  - `mode=payment`, valuta SEK, ett `price_data`-belopp = priset från databasen,
  - produktnamn `Halvhyra.se – anmälan och krav, ärende <kortId>`,
  - `customer_email`, `client_reference_id` = ärendets id, `metadata.arende_id`,
  - `payment_intent_data.statement_descriptor_suffix = HALVHYRA`, `payment_intent_data.metadata.arende_id`,
  - `locale=sv`, `success_url` = ärendesidan, `cancel_url` = /betala,
  - `expires_at` = om 24 timmar,
  - betalsätten följer kontots inställningar i Stripe.
- **Webhook** `POST /api/stripe`: `checkout.session.completed` med `payment_status=paid` och
  `checkout.session.async_payment_succeeded`. Övriga händelser kvitteras med 200 utan åtgärd.
  1. Kontrollera signatur. Hämta ärendet från `metadata.arende_id`.
  2. Registrera betalningen i `halvhyra_betalning` (unik på Stripe-id, så en dubblett gör ingenting).
  3. Kör `betald`. Misslyckas utskicket svarar webhooken 500, och Stripe försöker igen. Den dagliga körningen
     försöker också.
- Webhook-endpointen skapas via Stripes API med ägarens nyckel. Signeringshemligheten läggs som hemlighet i Cloudflare.

## Data (Supabase)

Nya kolumner i `halvhyra_arende`:

| Kolumn | Typ | Betydelse |
| --- | --- | --- |
| `pris` | integer | Kronor, 195–5 000 |
| `pris_satt` | date | Svensk dag då länken skickades |
| `betala_senast` | date | `pris_satt` + 14 |
| `betal_paminnelse` | boolean | Påminnelsen dag 7 skickad |
| `betald` | timestamptz | När Stripe bekräftade betalningen |
| `krav_status` | text | `vantar_granskning` / `skickat` |
| `krav_begart` | date | Dagen kravet togs fram (för påminnelsen till ägaren) |
| `krav_fran`, `krav_till` | date | Kravets period |
| `krav_min`, `krav_max` | integer | Spannet (null om spann saknas) |
| `krav_belopp` | integer | Beloppet ägaren valde |
| `krav_skickad` | date | |
| `garanti_slut` | date | `krav_skickad` + 60 |
| `garanti_varnad` | boolean | Varningen dag 53 skickad |
| `utfall` | text | `ja` / `nej` / `utgatt` |
| `utfall_belopp` | integer | Beviljad nedsättning i kronor (vid ja) |
| `utfall_datum` | date | |

`manadshyra` blir obligatorisk för nya ärenden. Statuskontrollen utökas med `vantar_betalning`, `obetald` och `avbruten`.
`halvhyra_meddelande.typ` får värdet `krav`.

Ny tabell `halvhyra_betalning`. Underlag för bokföringen, sparas i 7 år:

| Kolumn | Typ |
| --- | --- |
| `id` | uuid |
| `arende_id` | uuid, `references halvhyra_arende on delete set null` |
| `kort_id` | text (finns kvar om ärendet raderas) |
| `typ` | `betalning` / `aterbetalning` |
| `belopp` | integer (kronor) |
| `orsak` | null eller `nej` / `utgatt` / `mellanskillnad` / `manuell` / `dubbel` |
| `stripe_id` | text unique (session-id för betalning, återbetalnings-id efter lyckad återbetalning) |
| `stripe_betalning` | text (payment intent, behövs för återbetalning) |
| `status` | `klar` / `vantar` / `misslyckad` |
| `skapad`, `uppdaterad` | timestamptz |

RLS på utan policyer, som de andra tabellerna. Bara `halvhyra_`-objekt rörs. Databasen delas med MarkPortfolio.

## Sidor och anrop

- **/anmal:** fältet månadshyra och den nya texten om pris före formuläret.
- **/granska:** pris (förslag + fält) och Skicka betalningslänk i stället för Skicka till hyresvärden när betalning
  är på. När ärendet är betalt visas också betalstatus, avsnittet Krav (spann, beloppsfält, Skicka krav), avsnittet
  Utfall (Ja + belopp / Nej) och Betala tillbaka allt (med bekräftelsesteg). Återbetalningar listas.
- **/betala#token** (ny, token = HMAC `"betala:" + kortId`): pris, vad det bygger på, garantin, säljarens namn och
  adress, vad som står på kontoutdraget, länk till villkoren och en ruta som inte är förkryssad: *"Skicka anmälan
  direkt. Jag vet att jag kan ångra köpet inom 14 dagar och då får tillbaka hela beloppet."* Knappen **Betala X kr**.
  Om länken har gått ut, ärendet redan är betalt eller ärendet är stängt säger sidan det tydligt.
- **POST /api/betala** `{ token, direkt: true }` → `{ url }` till Stripe. Spärr mot för många anrop per IP.
- **POST /api/stripe:** webhook (se Stripe).
- **POST /api/arende/granska:** nya handlingar `pris`, `krav`, `utfall` och `allt_tillbaka`.
- **POST /api/arende/sida:** ny handling `krav` (kunden begär krav för tiden hittills). Formuläret för åtgärdat frågar
  bara efter datum.
- **Ärendesidan:** betalstatus, Kräv nedsättning för tiden hittills (betalt, inget krav, bristen kvar), kravet och
  utfallet när de finns.
- **Startsidan, Så funkar det, Vanliga frågor, Om, Villkor:** texter om att tjänsten är gratis ändras när betalning är
  på. Kalkylatorn och artiklarna är fortfarande gratis. Sajten lovar aldrig något som inte fungerar (styrs av läget).

## Lägen

- **Betalning på:** skarpt läge och dessutom `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SALJARE_NAMN`,
  `SALJARE_ADRESS` och `GRANSKARE_EPOST` (ägaren sätter priset och granskar kravet, så utan granskare går det inte).
  Saknas någon av dem fungerar tjänsten gratis som i dag: Godkänn skickar anmälan direkt, och inga pristexter visas.
  När betalning är på granskas alla ärenden, även i testläget.
- **Testläge:** betalning på när `HALVHYRA_TESTBETALNING=ja`. Då används en låtsas-Stripe (minne): /betala visar
  **Simulera betalning**, och återbetalningar registreras utan anrop. Dagens webbläsartester utan betalning ändras inte.

## Texter

- **Uppdraget** (ny version): *"Jag ger Halvhyra.se i uppdrag att anmäla bristen i mitt namn, ta emot hyresvärdens
  svar, hålla mig uppdaterad och skicka ett krav på hyresnedsättning i mitt namn. Halvhyra.se förhandlar inte åt mig
  och företräder mig inte i hyresnämnden."* Uppdraget utan krav gäller när betalning är av.
- **Kravbrevet** följer en fast mall, ingen AI. Innehåll:
  - anmälningsdag, brist, åtgärdsdag eller att bristen finns kvar,
  - belopp och period,
  - meningen att hyresgästen har rätt till skälig nedsättning av hyran när lägenheten är bristfällig (12 kap. 11 §
    jordabalken). Inga andra lagrum,
  - en begäran om skriftligt svar inom 14 dagar, till exempel genom avdrag på nästa hyresavi.

  Brevet innehåller inget hot och inget om att hålla inne hyran.
- **Nya mejl till kunden:** betalningslank, betalningPaminnelse, obetaldStangd, kravSkickat, aterbetalning (med
  orsak), utfallJa, utfallNej (hyresnämnden som nästa steg). "skickad" får en kvittodel: belopp, datum, säljare,
  betalnings-id och "Ingen moms tillkommer".
- **Nya mejl till ägaren:** kravAttGranska (med länk till /granska), garantiVarning, aterbetalningMisslyckades.
- **Överallt:** belopp och nedsättning är uppskattningar. Garantin gäller pengarna kunden betalar, inte att
  hyresvärden säger ja. Vi lovar aldrig ett visst utfall.
- **Villkoren:** pris, när betalning sker, garantin, återbetalning av mellanskillnad, ångerrätt (14 dagar, hela
  beloppet), säljarens namn och adress.
- **Integritetspolicyn:** Stripe tar emot betalningen, och vi ser aldrig kortuppgifter. Vi sparar belopp, datum och
  Stripes id. Uppgifter om betalningen sparas i 7 år enligt bokföringsreglerna, även om ärendet raderas.

## Säkerhet

- Belopp kommer alltid från databasen. Webbläsaren skickar aldrig ett pris eller ett återbetalningsbelopp.
- /betala, /granska och ärendesidan använder HMAC-token med olika prefix. En token för en sida fungerar inte på en
  annan.
- Webhooken kontrollerar Stripes signatur och tidsstämpel. Ärendet hämtas från metadata och jämförs med sessionens
  `client_reference_id`.
- Personuppgifter och kortuppgifter loggas aldrig. Loggar innehåller bara ärende-id och händelse.

## Fel

- **Betalningen registreras alltid före utskicket.** Misslyckas anmälan efter betalningen försöker Stripe (webhook 500)
  och den dagliga körningen igen. Samma idempotensnyckel som i dag (`anmalan-<id>`) gör att inget skickas två gånger.
- **Dubbletter från Stripe** stoppas av `stripe_id` som är unik.
- **Misslyckad återbetalning:** raden `misslyckad`, mejl till ägaren, nytt försök varje dag med samma nyckel.
- **Pris utanför 195–5 000 kr** eller kravbelopp utanför gränserna avvisas med ett tydligt fel på /granska.
- **Utgången länk på /betala:** sidan säger att länken har gått ut och att ärendet är stängt.

## Tester

- Enhetstester:
  - `nastaSteg`: alla nya händelser och alla tidsgränser (dag 7/14 betalning, 45 dagar krav, dag 53/60 garanti),
    otillåtna händelser ger null,
  - `prisforslag`: exemplet ovan, golv, tak, yta och varm kyla,
  - kravets spann och gränser,
  - återbetalningsbelopp: nej, mellanskillnad, utgatt, manuell efter tidigare återbetalning, aldrig mer än betalt,
  - kravbrevet: bara 12 kap. 11 § jordabalken, inga ord om att hålla inne hyran, inga andra lagrum (inget annat `§`),
  - webhook-signatur: rätt, fel, för gammal,
  - Stripe-anropen mot låtsas-fetch (rätt fält, idempotensnyckel).
- Anropstester för /api/betala, /api/stripe och de nya handlingarna.
- Webbläsartest (Playwright) i testläge med `HALVHYRA_TESTBETALNING=ja`, både med `next start` och i workerd: anmäl →
  bekräfta → granska och sätt pris → /betala → simulera betalning → anmälan skickad → åtgärdad → granska krav → skicka →
  markera Ja med lägre belopp → återbetalningen av mellanskillnaden syns. Plus /betala på 360 px utan sidledsscroll och
  att rutan inte är förkryssad.
- Före skarpt läge: en riktig betalning med Stripes testnycklar på halvhyra.se (webhook, utskick, återbetalning).

## Utanför den här versionen

Prenumeration, faktura, Swish direkt, flera krav per ärende, påminnelser till hyresvärden om kravet, AI som läser av
ja/nej, konto och inloggning, delvis ångerrätt (proportionellt belopp), förhandling och hyresnämnden.

## Innan betalningen slås på

Koden kan byggas och läggas ut innan dess. Sajten är gratis tills allt nedan är klart.

1. Ägaren lämnar säljarens namn och adress (`SALJARE_NAMN`, `SALJARE_ADRESS`). På Direktlön valde ägaren namnet
   "TK innovations" och bara orten (2026-11-11). Samma val får inte antas här utan att ägaren tillfrågas.
2. Juristen godkänner kravbrevet, det nya uppdraget, ångerrättstexten och villkoren, och svarar på:
   - om krav på hyresnedsättning i kundens namn kräver tillstånd för inkassoverksamhet,
   - om enskild firmas organisationsnummer (personnumret) måste visas på sajten. Ägaren vill inte visa det,
   - om Stripe är biträde eller självständigt personuppgiftsansvarig i integritetspolicyn.
3. Ägaren tar bort "AB" ur namnet i Stripe (offentligt namn och kontoutdragsnamn). Verksamheten är enskild firma.
4. ~~Moms~~ Klart: verksamheten är inte momsregistrerad (ägaren 2026-11-30). Kvittot och villkoren säger "Ingen moms
   tillkommer".
5. Ägaren kopierar Stripes testnycklar. Testbetalningen körs på halvhyra.se.
6. Ägaren säger ja till att betalningen slås på. Webhook och hemligheter i Cloudflare läggs in av Claude.
