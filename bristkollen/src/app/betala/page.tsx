import type { Metadata } from "next";
import { BetalaSida } from "@/components/BetalaSida";
import { SidHero } from "@/components/SidHero";

export const metadata: Metadata = {
  title: "Betala",
  robots: { index: false, follow: false },
};

/** Kundens betalningssida. Länken (med kod efter #) kommer bara i mejlet. */
export default function Betala() {
  return (
    <>
      <SidHero rubrik="Betala för ditt ärende" band={null} />
      <div className="mx-auto max-w-2xl px-4 py-10 break-words sm:px-6 sm:py-14">
        <BetalaSida />
      </div>
    </>
  );
}
