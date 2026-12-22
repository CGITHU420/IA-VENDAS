const allowedAffiliateHosts = [
  "shopee.com.br",
  "mercadolivre.com.br",
  "mercadolivre.com",
  "meli.la",
];

export function validateOffer(input) {
  const errors = [];
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const category = input.category;
  const marketplace = input.marketplace;
  const affiliateUrl = typeof input.affiliateUrl === "string" ? input.affiliateUrl.trim() : "";
  const imageUrl = typeof input.imageUrl === "string" ? input.imageUrl.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : "";
  const price = input.price === "" || input.price === undefined ? null : Number(input.price);

  if (title.length < 3 || title.length > 120) errors.push("O nome deve ter entre 3 e 120 caracteres.");
  if (!["casa", "eletronicos"].includes(category)) errors.push("Escolha uma categoria válida.");
  if (!["shopee", "mercadolivre"].includes(marketplace)) errors.push("Escolha um marketplace válido.");
  if (description.length > 240) errors.push("A descrição pode ter no máximo 240 caracteres.");
  if (affiliateUrl.length > 1000) errors.push("O link de afiliado é longo demais.");
  if (imageUrl.length > 2000) errors.push("A URL da imagem é longa demais.");
  if (price !== null && (!Number.isFinite(price) || price <= 0)) errors.push("Informe um preço maior que zero.");
  if (price === null) errors.push("Informe o preço da oferta.");

  if (!isAllowedMarketplaceUrl(affiliateUrl, marketplace)) {
    errors.push("O link de afiliado precisa usar HTTPS e o domínio da loja selecionada.");
  }

  let parsedImageUrl;
  try {
    parsedImageUrl = new URL(imageUrl);
  } catch {
    errors.push("Informe a URL pública da imagem do produto.");
  }
  if (parsedImageUrl && parsedImageUrl.protocol !== "https:") {
    errors.push("A imagem precisa estar em uma URL HTTPS pública.");
  }

  return {
    errors,
    offer: { title, category, marketplace, affiliateUrl, imageUrl, description, price },
  };
}

export function isAllowedMarketplaceUrl(value, marketplace) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;

    const hostname = url.hostname.toLowerCase();
    const hostAllowed = allowedAffiliateHosts.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`),
    );
    if (!hostAllowed) return false;

    if (marketplace === "shopee") return hostname === "shopee.com.br" || hostname.endsWith(".shopee.com.br");
    if (marketplace === "mercadolivre") {
      return (
        hostname === "mercadolivre.com.br" ||
        hostname.endsWith(".mercadolivre.com.br") ||
        hostname === "mercadolivre.com" ||
        hostname.endsWith(".mercadolivre.com") ||
        hostname === "meli.la"
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function formatPrice(price) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(price);
}

export function buildInstagramCaption(offer) {
  return [
    `✨ ${offer.title}`,
    `${formatPrice(offer.price)}`,
    offer.description,
    "Confira o link na bio.",
    "Link de afiliado: posso receber comissão pela compra. #publi #afiliado",
  ]
    .filter(Boolean)
    .join("\n");
}

export function getScheduledSlot(date, hours, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const hour = Number(values.hour);
  if (Number(values.minute) > 4 || !hours.includes(hour)) return null;
  return `${values.year}-${values.month}-${values.day}-${String(hour).padStart(2, "0")}`;
}
