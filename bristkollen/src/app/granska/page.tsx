import type { Metadata } from "next";
import { GranskaSida } from "@/components/GranskaSida";
import { SidHero } from "@/components/SidHero";

export const metadata: Metadata = {
  title: "Granska ärende",
  robots: { index: false, follow: false },
};

/** Ägarens granskningssida. Länken (med kod efter #) kommer bara i mejlet till granskaren. */
export default function Granska() {
  return (
    <>
      <SidHero rubrik="Granska ärende" band={null} />
      <div className="mx-auto max-w-2xl px-4 py-10 break-words sm:px-6 sm:py-14">
        <GranskaSida />
      </div>
    </>
  );
}
