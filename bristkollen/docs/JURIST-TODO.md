# Att granska för jurist

Allt innehåll i fas 1 är utkast. Inget är juridiskt granskat. Bocka av punkt för punkt och skriv kommentarer direkt i
filen.

## 1. Procenttabellen

Fil: `src/data/procentsatser.ts`. Visas i kalkylatorn och på `/kalkylator`.

| Brist | Spann | Källa |
| --- | --- | --- |
| Störande buller | 10–35 % | Hyresgästföreningens referenstabell, enligt Hem & Hyra |
| Störande granne | 10–40 % | Samma |
| Buller, damm och obehag under renovering | 10–20 % | fastigheter.se |
| Kök eller badrum går inte att använda | 35–45 % | fastigheter.se anger cirka 40 %. Spannet är ett utkast |
| Kyla, 18–20 °C | 0–10 % | Hem & Hyras tabell från 2019: "20–18 grader: <10 procent" |
| Kyla, 16–18 °C | 0–50 % | Samma tabell: "17–16 grader: <50 procent" |
| Kyla, under 16 °C | 0–100 % | Samma tabell: "<16 grader: <100 procent" |
| Trasig hiss | 0–5 % | Hyresgästföreningens referenstabell, enligt Hem & Hyra, anger 5 %. Spannet från 0 % är vårt utkast |
| Trasig tvättstuga | 5–10 % | Samma tabell ("tvättstuga och torkmöjligheter") |
| Mögel | 10–35 % | Samma tabell |
| Vattenskada | 0–100 % av den yta som inte går att använda | Samma tabell anger 100 % för obrukbar yta ("för de kvadratmeter som påverkas"). Spannet från 0 % är vårt utkast |

Hiss, tvättstuga, mögel och vattenskada lades till 2026-11-25 på ägarens begäran. Regel: när källan bara anger ett
värde visar vi ett spann från 0 %, eftersom vi aldrig visar exakta belopp. Vid vattenskada frågar kalkylatorn efter
lägenhetens yta och den yta som inte går att använda, och räknar procent × obrukbar yta ÷ total yta.

**Kyla bytt 2026-12-03.** Fram till dess visade vi 18–20 °C: 0–5 % och under 18 °C: 5–25 %. Ägaren bad 2026-12-03 om
värdena från Hem & Hyras tabell från 2019 (https://www.hemhyra.se/nyheter/sa-mycket-kan-din-hyra-sankas-vid-fel-i-lagenheten/,
publicerad 24 januari 2019, uppdaterad 12 november 2019). Tabellen anger bara en övre gräns, så spannen börjar på 0 %.
Enligt fotnoten bygger siffrorna på Sabos nyckeltal, vägledande domar eller beslut och uppskattningar från
Hyresgästföreningens jurister. Den äldre referenstabellen (Hem & Hyra, "Så mycket kan din hyra sänkas") anger 16–17 °C:
30–50 % och under 16 °C: 100 %.

- [ ] Är spannen rimliga som riktmärken? Får vi visa dem på det här sättet?
- [ ] Är det rimligt att låta spannet börja på 0 % när källan bara anger ett värde (hiss, vattenskada)?
- [ ] Vattenskada: är det rätt att bara räkna yta som inte går att använda alls? Fukt och lukt utan obrukbar yta ger
      i dag inget belopp.
- [ ] Kyla: är det rimligt att visa 0–100 % under 16 °C? Prisförslaget för kyla bygger på mitten av spannet.
- [ ] Gränser för kyla: under 16,0 °C ger "under 16". 16,0 till och med 17,9 °C ger "16–18". 18,0 till och med 19,9 °C
      ger "18–20". **20,0 °C eller mer räknas inte som kallt.** Är det rätt att 20,0 °C inte ger något?
- [ ] Är det rätt att räkna buller och damm under ett stambyte som "renovering"?

## 2. Kalkylatorn

Filer: `src/lib/kalkylator.ts` och `src/components/Kalkylator.tsx`.

- [ ] Formeln: månadshyra × procentsats × antal dagar ÷ 30. Dagarna räknas som skillnaden mellan datumen. Dagen för
      anmälan räknas alltså inte med som en egen dag – en anmälan den 1 och en åtgärd den 2 ger 1 dag. Stämmer det?
- [ ] Vi frågar efter dagen då **hyresvärden fick** anmälan och föreslår ett senare datum hellre än ett för tidigt. Är
      det rätt utgångspunkt?
- [ ] Beloppen avrundas till tiotal kronor (lägsta nedåt, högsta uppåt) och visas alltid som spann med texten
      "Uppskattning – ingen garanti".
- [ ] **Text när bristen inte är anmäld skriftligt.** Uppdraget sa att hyresgästen "hittills inte har rätt till någon
      nedsättning". Lagen kräver dock inte skriftlighet: nedsättningen gäller från när hyresvärden får veta. Därför
      står det i stället: *"Du kan inte räkna med någon nedsättning för tiden hittills. Hyran kan sänkas först från den
      dag hyresvärden får veta om bristen. Utan en skriftlig anmälan är det svårt att visa vilken dag det var."* Är
      formuleringen korrekt?
- [ ] "Varje dag utan skriftlig anmälan kan kosta dig ungefär X–Y kr" (månadshyra × procent ÷ 30 per dag).
- [ ] Hjälptext: "Skriftligt betyder till exempel brev, e-post eller hyresvärdens formulär för felanmälan." Räcker
      e-post och webbformulär?
- [ ] Vid renovering, kök eller badrum visas en notis om att hyresavtalet kan begränsa rätten vid underhåll.

## 3. Artiklarna

Filer: `src/content/artiklar/*.mdx` (metadata och källor i `src/content/artiklar.ts`). Alla har rutan "Detta är allmän
information, inte juridisk rådgivning", ett datum för "senast granskad" och en källförteckning. Texterna bygger bara
på de nio fakta i uppdraget och på procenttabellen.

- [ ] **Kallt i lägenheten – har du rätt till sänkt hyra?** Riktvärdena 18 och 20 °C och räkneexemplet
      (9 000 kr, 16 °C, 30 dagar → 0–4 500 kr). Rådet att mäta i flera rum och vid olika tider.
- [ ] **Hyresreduktion vid stambyte och renovering.** Den enkla förklaringen av *sedvanligt underhåll* ("underhåll som
      är vanligt och som du kan räkna med när du bor i ett hus"). Återgivningen av 12 kap. 16 § tredje stycket JB och
      NJA 2002 s. 378. Rådet att skriva till hyresvärden även när hyresvärden vet om renoveringen.
- [ ] **Så anmäler du en brist till hyresvärden.** Exemplet med oktober som inte räknas. Beskrivningen av rekommenderat
      brev. Mallen, särskilt meningen "Jag begär nedsättning av hyran från och med i dag tills bristen är åtgärdad".
- [ ] **Störande buller eller grannar.** Att nedsättning kan krävas även när hyresvärden inte orsakat störningen
      (Fastighetsägarnas vägledning). Rådet om störningsdagbok.
- [ ] **Får jag hålla inne hyran?** Svaret nej, beskrivningen av deposition hos länsstyrelsen (minst en vecka före
      förfallodagen, länsstyrelsen bedömer inte beloppet) och stycket om förenklat tvistemål (halva prisbasbeloppet,
      29 600 kr år 2026, ombudskostnader ersätts normalt inte).
- [ ] Förklaringar av facktermer i alla artiklar: hyresnämnden ("en myndighet som hjälper till när hyresgäster och
      hyresvärdar inte är överens"), förelägga, deponera, förfallodag, ombud, skälig, bristfällig.
- [ ] Vanliga frågor på startsidan (`src/components/VanligaFragor.tsx`) och rutan "Håll aldrig inne hyran".

## 4. Villkoren

Fil: `src/content/sidor/villkor.mdx`.

- [ ] Vem som driver tjänsten (enskild näringsverksamhet – namn och organisationsnummer?).
- [ ] Ansvarsbegränsningen mot konsumentskyddande regler.
- [ ] Texten om pris, garanti och ångerrätt i villkoren, och vad som krävs för distansavtal och ångerrätt. Se avsnitt 8.

## 5. Integritetspolicyn

Fil: `src/content/sidor/integritet.mdx`. Samtyckestexten finns i `src/components/Vantelista.tsx`.

- [ ] Personuppgiftsansvarig (fylls i).
- [ ] Rättsliga grunder: samtycke för väntelistan, berättigat intresse för statistik och spamskydd.
- [ ] Lagringstid: förslaget är högst 24 månader.
- [ ] Cloudflare (driver webbplatsen sedan 2026-11-30, tidigare Vercel) som amerikanskt företag: överföring till USA och vilka skyddsåtgärder som gäller.
- [ ] Beskrivningen av Plausible (inga kakor, inga sparade IP-adresser) och av IP-adressen i spamskyddet (cirka 10
      minuter i arbetsminnet, aldrig i databasen).
- [ ] Postnummer och bristtyp: är det rätt att se dem som personuppgifter tillsammans med e-posten? Det har vi utgått
      från.
- [ ] Samtyckestexten vid väntelistan.

## 6. Anmälan till hyresvärden (fas 2, byggd 2026-11-25)

Filer: `src/lib/anmalan/brev.ts` (texterna), `src/components/AnmalanFormular.tsx`, `src/app/api/anmalan/`.

- [ ] Brevtexten, särskilt: "Jag begär nedsättning av hyran från och med den dag ni tar emot den här anmälan, tills
      bristen är åtgärdad."
- [ ] Avsändaren visas som "Namn via Halvhyra.se" från vår adress. Svar går till ärendets egen adress (reply-to)
      och vidare till hyresgästen, som också får en kopia. Sista stycket säger att anmälan skickades via oss på uppdrag av hyresgästen.
- [ ] Gäller ett mejl som vi skickar som hyresgästens skriftliga anmälan? (Se öppen fråga 3.)
- [ ] Skyddet mot missbruk: inget skickas förrän hyresgästen har bekräftat via en länk till sin egen e-post (giltig i
      24 timmar). Räcker det?
- [ ] Lagringstid: förslaget är 3 år efter avslut för ärenden. Obekräftade raderas automatiskt efter 24 timmar.
- [ ] Nya avsnitt i villkoren och integritetspolicyn (rättslig grund: avtal, Resend som biträde i USA).
- [ ] Uppdraget (`UPPDRAG_TEXT` i `src/lib/arende/validering.ts`): räcker det som fullmakt för att anmäla, ta emot svar
      och skicka påminnelser i hyresgästens namn? Behövs signering (BankID) senare?
- [ ] Mallarna för påminnelse och kundens svar (`src/lib/arende/brev.ts`) och sidfoten.
- [ ] AI läser hyresvärdens mejl (personuppgifter om hyresvärdens anställda). Anthropic som biträde, överföring till USA.
- [ ] Mejl från andra än hyresvärden till ärendets adress sparas men skickas inte vidare. Okej att spara dem?

## 7. Marknadsföring och påståenden

- [ ] Rubriken "Du kan ha rätt till sänkt hyra" och att vi aldrig lovar ett visst utfall.
- [ ] Att vi nämner Hyresgästföreningen, Folkhälsomyndigheten, Fastighetsägarna och Lawline som källor. På om-sidan står
      också att vi inte samarbetar med Hyresgästföreningen eller någon myndighet.
- [ ] Namnet "Halvhyra.se" (valt 2026-11-27). Kan det uppfattas som ett löfte om halverad hyra? De flesta
      procentsatserna ligger på 0–45 %.
- [ ] Utseendet liknar medvetet orimlighyra.se (samma färger, typsnittet Poppins och samma upplägg), på ägarens begäran.
      Vi använder inte deras namn, logga, bilder, texter eller betalda typsnitt. Finns det risk att det räknas som en
      förväxlingsbar efterbildning (14 § marknadsföringslagen)?

## 8. Betalning med garanti (byggd 2026-11-30, inte påslagen)

Spec: `docs/superpowers/specs/2026-11-30-betalning-design.md`. Betalningen slås på först när punkterna nedan är klara.

- [ ] **Krav i kundens namn:** kräver det tillstånd för inkassoverksamhet att vi skickar ett krav på hyresnedsättning i
      kundens namn (ett krav per ärende, ingen förhandling, ingen indrivning)? Mall: `skapaKrav` i `src/lib/arende/brev.ts`.
- [ ] **Kravbrevet:** är texten korrekt? Enda lagrummet är 12 kap. 11 § jordabalken. Svar begärs inom 14 dagar.
- [ ] **Uppdraget med krav** (`UPPDRAG_MED_KRAV_TEXT` i `src/lib/arende/validering.ts`).
- [ ] **Ångerrätt:** kunden kryssar i "Skicka anmälan direkt. Jag vet att jag kan ångra köpet inom 14 dagar och då får
      tillbaka hela beloppet." Räcker det, och stämmer villkorstexten "Pris, garanti och ångerrätt"?
- [ ] **Garantin:** formuleringarna på /betala, i mejlen (`src/lib/betalning/mejl.ts`) och i villkoren. Lovar vi något
      utfall någonstans?
- [ ] **Säljaruppgifter:** måste enskild firmas organisationsnummer (ägarens personnummer) visas? Ägaren vill inte visa
      det. Räcker namn och ort som adress?
- [ ] **Stripe i integritetspolicyn:** är Stripe biträde eller självständigt personuppgiftsansvarig?
- [ ] **Sparande i 7 år** av betalningsuppgifter även när ärendet raderas.
- [ ] **Nej-beskedet** hänvisar till hyresnämnden som nästa steg utan att beskriva vad nämnden kan göra. Räcker det?
- [ ] **Kravbrevets sidfot** säger "Anmälan skickas via Halvhyra.se …" även i kravet (samma sidfot som anmälan). Ska
      den formuleras om för kravet?
- [ ] **Bristen finns kvar:** kravet gäller till dagen kravet togs fram, men skickas när ägaren har granskat (kan vara
      senare). Brevet förbehåller inte rätten till nedsättning för tiden efter det. Behövs ett sådant förbehåll?
- [ ] **Åtgärdat samma dag:** ägaren avgör om pengarna betalas tillbaka (ingen automatisk återbetalning). Räcker
      villkorstexten, och stämmer "pengarna tillbaka om hyresvärden inte går med på sänkt hyra" på /anmal och Om-sidan
      med det?
- [ ] **Stripe-uppgifter:** vi skickar kundens e-post och ärendenummer till Stripe. Stripe-avtalet för svenska säljare är
      normalt med Stripes irländska bolag – stämmer integritetstexten?
- [ ] **Artikel 6.1 c GDPR** (bokföringsreglerna) i integritetspolicyn – rätt hänvisning?

## Öppna frågor

1. **Krävs inkassotillstånd från Finansinspektionen för fas 5?**
   *Notis från utvecklingen:* tillstånd enligt inkassolagen (1974:182) har hittills getts av Integritetsskyddsmyndigheten
   (IMY). Det har funnits förslag om att flytta tillsynen till Finansinspektionen. Bekräfta vilken myndighet som gäller
   och om no cure, no pay med ombud räknas som inkassoverksamhet.
2. **Prövas tvister om hyresnedsättning i hyresnämnden eller i tingsrätten, och vilken preskriptionstid gäller
   (12 kap. 61 § JB)?** Svaret påverkar artikeln "Får jag hålla inne hyran?" och vägledningen i fas 3. Kalkylatorn
   varnar i dag inte för gamla anmälningsdatum.

### Fler frågor som dök upp under bygget

3. Fas 2: får vi skicka anmälan till hyresvärden *för* hyresgästens räkning från vår e-posttjänst? Gäller den som
   hyresgästens egen skriftliga anmälan?
4. Fas 2: hur länge får eller bör vi spara utskick och bevis om hyresgästen ber om radering, när de kan behövas som
   bevis i en tvist?
5. Fas 4: räcker ett aktivt val för att visa "grannar på din adress har anmält samma brist", om vi bara visar antal och
   bara när minst 3 har anmält?
