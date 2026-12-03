/**
 * Besöksräknaren. Tar emot en träff från sidan (navigator.sendBeacon) och räknar upp dagens antal. Robotar, andra
 * sajter och trasiga träffar räknas inte. Svaret är alltid tomt, och ett fel får aldrig märkas på sidan.
 */
import { EGNA_HOST, isBot, rader, stockholmDay } from "@/lib/matning";
import { hamtaStatistik } from "@/lib/statistik";

const MAX_TECKEN = 2000;

export async function POST(request: Request): Promise<Response> {
  const tomt = new Response(null, { status: 204 });
  if (isBot(request.headers.get("user-agent") ?? "")) return tomt;
  const origin = request.headers.get("origin");
  if (origin !== null) {
    try {
      if (!EGNA_HOST.includes(new URL(origin).hostname)) return tomt;
    } catch {
      return tomt;
    }
  }
  const text = await request.text();
  if (text.length > MAX_TECKEN) return tomt;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return tomt;
  }
  const rows = rader(body);
  const lagring = hamtaStatistik();
  if (rows.length === 0 || !lagring) return tomt;
  try {
    await lagring.rakna(stockholmDay(new Date()), rows);
  } catch (e) {
    console.error("Besöksräknaren kunde inte spara:", e instanceof Error ? e.message : "okänt fel");
  }
  return tomt;
}
