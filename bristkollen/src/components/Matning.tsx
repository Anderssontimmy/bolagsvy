"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { sidvisning } from "@/lib/analys";

/** Räknar en sidvisning vid varje ny sida, även när Next byter sida utan att ladda om. Ritar ingenting. */
export function Matning() {
  const pathname = usePathname();
  useEffect(() => {
    sidvisning(pathname);
  }, [pathname]);
  return null;
}
