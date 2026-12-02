import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { Textsida } from "@/components/Textsida";
import { brand } from "@/config/brand";
import Innehall from "@/content/sidor/villkor.mdx";
import { saljare } from "@/lib/arende/tjanst";

export const metadata: Metadata = {
  title: "Villkor",
  description: "Villkor för att använda tjänsten.",
  alternates: { canonical: "/villkor" },
};

/**
 * Säljarens namn och adress visas bara när betalning är på (läses vid varje visning).
 * Samma klasser som rubriker och stycken i MDX-sidorna (src/mdx-components.tsx).
 */
async function Saljaruppgifter() {
  await connection();
  const s = saljare();
  if (!s) return null;
  return (
    <>
      <h2 className="mt-12 mb-3 text-2xl font-semibold sm:text-[1.75rem]">Säljare</h2>
      <p className="my-4">
        {s.namn}, {s.adress}. E-post: {brand.kontaktEpost}.
      </p>
    </>
  );
}

export default function Villkor() {
  return (
    <Textsida titel="Villkor" uppdaterad="2026-11-30">
      <Innehall />
      <Suspense fallback={null}>
        <Saljaruppgifter />
      </Suspense>
    </Textsida>
  );
}
