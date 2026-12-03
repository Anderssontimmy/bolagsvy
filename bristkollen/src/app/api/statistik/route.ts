/** Statistiken för adminsidan: alla rader de senaste dagarna. Kräver STATS_KEY som "Authorization: Bearer <nyckel>". */
import { stockholmDay } from "@/lib/matning";
import { hamtaStatistik } from "@/lib/statistik";

const MAX_DAGAR = 90;

export async function GET(request: Request): Promise<Response> {
  const nyckel = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const ratt = process.env.STATS_KEY?.trim();
  if (!ratt || nyckel !== ratt) return json({ fel: "Fel nyckel" }, 401);
  const lagring = hamtaStatistik();
  if (!lagring) return json({ fel: "Statistiken är inte inställd" }, 503);
  const dagar = Math.min(MAX_DAGAR, Math.max(1, Number(new URL(request.url).searchParams.get("dagar")) || 30));
  const fran = stockholmDay(new Date(Date.now() - (dagar - 1) * 86_400_000));
  try {
    return json({ fran, idag: stockholmDay(new Date()), rader: await lagring.hamta(fran) });
  } catch (e) {
    console.error("Statistiken kunde inte hämtas:", e instanceof Error ? e.message : "okänt fel");
    return json({ fel: "Statistiken kunde inte hämtas" }, 502);
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
