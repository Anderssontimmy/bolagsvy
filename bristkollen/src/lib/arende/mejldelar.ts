/** Delade bitar i mejlen till kunden. Används av kundmejl.ts och betalning/mejl.ts. */
import { brand } from "@/config/brand";

export const HYRAN = "Betala hyran som vanligt. Håll aldrig inne hyran – då riskerar du att förlora lägenheten.";
export const ARTIKEL = `${brand.url}/artiklar/sa-anmaler-du-en-brist`;
export const avslut = (lank: string) => `Följ ditt ärende här:\n${lank}\n\nVänliga hälsningar\n${brand.namn}`;
export const hej = (a: { kundNamn: string }) => `Hej ${a.kundNamn}!`;
/** I varje mejl till ägaren med en granskningslänk. Länken ger full tillgång till ärendet. */
export const VIDAREBEFORDRA_INTE = "Vidarebefordra inte det här mejlet – länken ger full tillgång till ärendet.";
