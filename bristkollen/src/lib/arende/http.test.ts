import { describe, expect, it } from "vitest";
import { ipFran } from "./http";

const med = (headers: Record<string, string>) => new Request("http://localhost:3000/api/x", { method: "POST", headers });

describe("ipFran", () => {
  it("föredrar cf-connecting-ip, som Cloudflare sätter och klienten inte kan styra", () => {
    expect(ipFran(med({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1, 10.0.0.1" }))).toBe("203.0.113.7");
  });
  it("faller tillbaka på första värdet i x-forwarded-for", () => {
    expect(ipFran(med({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }))).toBe("198.51.100.1");
  });
  it("ett tomt cf-connecting-ip räknas som saknat", () => {
    expect(ipFran(med({ "cf-connecting-ip": "  ", "x-forwarded-for": "198.51.100.1" }))).toBe("198.51.100.1");
  });
  it("utan någon av dem blir det okand", () => {
    expect(ipFran(med({}))).toBe("okand");
  });
});
