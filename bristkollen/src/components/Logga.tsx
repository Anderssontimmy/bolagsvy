import Image from "next/image";
import logga from "@/assets/logga.png";
import { brand } from "@/config/brand";

/**
 * Ordmärket: vita bokstäver, procenttecken och båge i persika. Gjord för mörk bakgrund (fotot och det gröna).
 * Alt-texten är namnet, så länken runt loggan får ett namn för skärmläsare.
 */
export function Logga({ className = "", direkt = false }: { className?: string; direkt?: boolean }) {
  return <Image src={logga} alt={brand.namn} loading={direkt ? "eager" : "lazy"} className={`w-auto ${className}`} />;
}
