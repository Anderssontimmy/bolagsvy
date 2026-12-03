import type { Metadata } from "next";
import { AdminStatistik } from "@/components/AdminStatistik";
import { SidHero } from "@/components/SidHero";

export const metadata: Metadata = {
  title: "Statistik",
  description: "Besöksstatistik för Halvhyra.se.",
  robots: { index: false, follow: false },
};

/** Ägarens statistik. Sidan är tom utan nyckel och indexeras aldrig. */
export default function AdminPage() {
  return (
    <>
      <SidHero rubrik="Statistik" band={null} />
      <div className="mx-auto w-full max-w-5xl px-4 pt-8 pb-16 sm:px-6 sm:pt-12">
        <AdminStatistik />
      </div>
    </>
  );
}
