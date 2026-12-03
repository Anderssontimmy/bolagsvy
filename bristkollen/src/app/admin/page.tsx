import type { Metadata } from "next";
import { AdminStatistik } from "@/components/AdminStatistik";

export const metadata: Metadata = {
  title: "Statistik",
  description: "Besöksstatistik för Halvhyra.se.",
  robots: { index: false, follow: false },
};

/** Ägarens statistik. Sidan är tom utan nyckel och indexeras aldrig. */
export default function AdminPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 pt-8 pb-16 sm:px-6 sm:pt-12">
      <h1 className="mb-8 text-4xl font-semibold">Statistik</h1>
      <AdminStatistik />
    </div>
  );
}
