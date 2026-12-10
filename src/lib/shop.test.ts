import { describe, expect, it } from "vitest"
import {
  checkoutOpen,
  compactCount,
  discountPercent,
  formatMoney,
  fractionDigits,
  sizedImage,
  storeHost,
  toMinorUnits,
} from "./shop"
import type { ShopCheckout, ShopCheckoutStatus } from "./shop"

// Intl output uses no-break spaces in places; compare on plain spaces.
const plain = (s: string) => s.replace(/\s/g, " ")

describe("fractionDigits", () => {
  it.each([
    ["USD", 2],
    ["EUR", 2],
    ["INR", 2],
    ["JPY", 0],
    ["KRW", 0],
    ["KWD", 3],
    ["BHD", 3],
    // Well-formed but unknown codes get Intl's default.
    ["XYZ", 2],
    // Malformed codes make Intl throw; fall back to 2.
    ["us", 2],
    ["", 2],
    ["dollars", 2],
  ])("%j → %d", (currency, want) => {
    expect(fractionDigits(currency)).toBe(want)
  })
})

describe("formatMoney", () => {
  it.each([
    [2999, "USD", "en-US", "$29.99"],
    [4000, "USD", "en-US", "$40"],
    [2950, "USD", "en-US", "$29.50"],
    [5, "USD", "en-US", "$0.05"],
    [0, "USD", "en-US", "$0"],
    [123456789, "USD", "en-US", "$1,234,567.89"],
    [3650, "JPY", "en-US", "¥3,650"],
    [365000, "INR", "en-IN", "₹3,650"],
    [12345000, "INR", "en-IN", "₹1,23,450"],
    [1500, "KWD", "en-US", "KWD 1.500"],
    [1000, "KWD", "en-US", "KWD 1"],
    [-2999, "USD", "en-US", "-$29.99"],
  ])("%d %s (%s) → %s", (amount, currency, locale, want) => {
    expect(plain(formatMoney(amount, currency, locale))).toBe(want)
  })

  it("falls back to a plain amount and code when Intl rejects the currency", () => {
    expect(formatMoney(2999, "dollars", "en-US")).toBe("29.99 dollars")
    expect(formatMoney(4000, "us", "en-US")).toBe("40 us")
  })

  it("is deterministic for a fixed locale", () => {
    expect(formatMoney(199900, "EUR", "de-DE")).toBe(
      formatMoney(199900, "EUR", "de-DE")
    )
    expect(plain(formatMoney(199900, "EUR", "de-DE"))).toBe("1.999 €")
  })
})

describe("toMinorUnits", () => {
  it.each([
    [40, "USD", 4000],
    [19.99, "USD", 1999],
    [0.1 + 0.2, "USD", 30],
    [1.005, "USD", 100],
    [500, "JPY", 500],
    [1.5, "KWD", 1500],
    [0, "USD", 0],
  ])("%d %s → %d", (amount, currency, want) => {
    expect(toMinorUnits(amount, currency)).toBe(want)
  })

  it("round-trips with formatMoney", () => {
    expect(formatMoney(toMinorUnits(29.99, "USD"), "USD", "en-US")).toBe("$29.99")
  })
})

describe("discountPercent", () => {
  const usd = (amount: number) => ({ amount, currency: "USD" })
  it.each([
    ["no list price", usd(1000), undefined, null],
    ["same price", usd(1000), usd(1000), null],
    ["list below price", usd(1000), usd(900), null],
    ["a quarter off", usd(7500), usd(10000), 25],
    ["rounds to whole percent", usd(6667), usd(10000), 33],
    ["under half a percent is no sale", usd(1999), usd(2000), null],
    ["free", usd(0), usd(1000), 100],
    ["zero list price", usd(0), usd(0), null],
    ["different currencies", usd(500), { amount: 1000, currency: "EUR" }, null],
  ])("%s", (_name, price, list, want) => {
    expect(discountPercent(price, list)).toBe(want)
  })
})

describe("sizedImage", () => {
  it.each([
    [
      "adds a width to Shopify CDN images",
      "https://cdn.shopify.com/s/files/1/shoe.jpg",
      400,
      "https://cdn.shopify.com/s/files/1/shoe.jpg?width=400",
    ],
    [
      "replaces an existing width and keeps other params",
      "https://cdn.shopify.com/s/files/1/shoe.jpg?v=123&width=2048",
      300,
      "https://cdn.shopify.com/s/files/1/shoe.jpg?v=123&width=300",
    ],
    [
      "rounds the width",
      "https://cdn.shopify.com/a.png",
      199.6,
      "https://cdn.shopify.com/a.png?width=200",
    ],
    [
      "leaves other hosts alone",
      "https://images.example.com/a.png",
      300,
      "https://images.example.com/a.png",
    ],
    [
      "leaves look-alike hosts alone",
      "https://cdn.shopify.com.evil.example/a.png",
      300,
      "https://cdn.shopify.com.evil.example/a.png",
    ],
    ["leaves a store's own CDN alone", "https://shop.example/cdn/a.png", 300, "https://shop.example/cdn/a.png"],
    ["returns unparseable input as is", "not a url", 300, "not a url"],
    ["returns an empty string as is", "", 300, ""],
  ])("%s", (_name, url, width, want) => {
    expect(sizedImage(url, width)).toBe(want)
  })
})

describe("compactCount", () => {
  it.each([
    [0, "0"],
    [7, "7"],
    [999, "999"],
    [1000, "1K"],
    [1234, "1.2K"],
    [9999, "10K"],
    [12_345, "12K"],
    [999_499, "999K"],
    [2_000_000, "2M"],
  ])("%d → %s", (count, want) => {
    expect(compactCount(count)).toBe(want)
  })
})

describe("storeHost", () => {
  it.each([
    [{ url: "https://www.allbirds.com/", domain: "allbirds.myshopify.com" }, "allbirds.com"],
    [{ url: "https://shop.brand.co.uk/products/x", domain: "b.myshopify.com" }, "shop.brand.co.uk"],
    [{ url: "https://WWW.Example.com", domain: "e.myshopify.com" }, "example.com"],
    [{ url: "https://wwwexample.com", domain: "e.myshopify.com" }, "wwwexample.com"],
    [{ url: "", domain: "fallback.myshopify.com" }, "fallback.myshopify.com"],
    [{ url: "allbirds.com", domain: "allbirds.myshopify.com" }, "allbirds.myshopify.com"],
  ])("%j → %s", (seller, want) => {
    expect(storeHost(seller)).toBe(want)
  })
})

describe("checkoutOpen", () => {
  const now = Date.parse("2026-12-09T12:00:00Z")
  const checkout = (
    status: ShopCheckoutStatus,
    expiresAt?: string
  ): ShopCheckout => ({
    id: "c1",
    shop: "s.myshopify.com",
    store: "S",
    status,
    currency: "USD",
    lines: [],
    totals: [],
    messages: [],
    links: [],
    ...(expiresAt !== undefined ? { expiresAt } : {}),
  })

  it.each([
    ["incomplete", true],
    ["requires_escalation", true],
    ["ready_for_complete", true],
    ["complete_in_progress", true],
    ["completed", false],
    ["canceled", false],
  ] as const)("%s without expiry → %s", (status, want) => {
    expect(checkoutOpen(checkout(status), now)).toBe(want)
  })

  it.each([
    ["in the future", "2026-12-09T12:00:01Z", true],
    ["in the past", "2026-12-09T11:59:59Z", false],
    ["exactly now", "2026-12-09T12:00:00Z", false],
    ["unparseable (trust the status)", "soon", true],
    ["empty (no expiry)", "", true],
  ])("expiry %s", (_name, expiresAt, want) => {
    expect(checkoutOpen(checkout("incomplete", expiresAt), now)).toBe(want)
  })

  it("is closed once paid even before expiry", () => {
    expect(checkoutOpen(checkout("completed", "2027-01-01T00:00:00Z"), now)).toBe(false)
  })
})
