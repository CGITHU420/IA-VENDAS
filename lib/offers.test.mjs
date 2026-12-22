import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInstagramCaption,
  getScheduledSlot,
  isAllowedMarketplaceUrl,
  validateOffer,
} from "./offers.mjs";

test("validates marketplace affiliate links against the selected store", () => {
  assert.equal(isAllowedMarketplaceUrl("https://s.shopee.com.br/example", "shopee"), true);
  assert.equal(
    isAllowedMarketplaceUrl("https://www.mercadolivre.com.br/item/123", "mercadolivre"),
    true,
  );
  assert.equal(isAllowedMarketplaceUrl("https://example.com/redirect", "shopee"), false);
  assert.equal(isAllowedMarketplaceUrl("http://shopee.com.br/item", "shopee"), false);
  assert.equal(isAllowedMarketplaceUrl("https://mercadolivre.com.br/item", "shopee"), false);
});

test("validates offer data and requires a public HTTPS product image", () => {
  const { errors } = validateOffer({
    title: "Cafeteira compacta",
    category: "casa",
    marketplace: "shopee",
    affiliateUrl: "https://s.shopee.com.br/example",
    imageUrl: "http://images.example/product.jpg",
    price: "129.90",
  });
  assert.ok(errors.includes("A imagem precisa estar em uma URL HTTPS pública."));
});

test("builds an Instagram caption with affiliate disclosure and no false clickable link", () => {
  const caption = buildInstagramCaption(
    { title: "Luminária", price: 49.9, description: "Luz para sua mesa." },
  );
  assert.match(caption, /R\$\s*49,90/);
  assert.match(caption, /Confira o link na bio/);
  assert.match(caption, /posso receber comissão/);
});

test("returns one configured local-time slot during its first five minutes", () => {
  assert.equal(
    getScheduledSlot(new Date("2026-12-22T12:00:00.000Z"), [9, 14, 19], "America/Sao_Paulo"),
    "2026-12-22-09",
  );
  assert.equal(
    getScheduledSlot(new Date("2026-12-22T12:04:00.000Z"), [9, 14, 19], "America/Sao_Paulo"),
    "2026-12-22-09",
  );
  assert.equal(
    getScheduledSlot(new Date("2026-12-22T12:05:00.000Z"), [9, 14, 19], "America/Sao_Paulo"),
    null,
  );
});
