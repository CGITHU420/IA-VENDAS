import { createHmac, timingSafeEqual, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildInstagramCaption, formatPrice, getScheduledSlot, validateOffer } from "./lib/offers.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDirectory = path.join(root, "data");
const offersFile = path.join(dataDirectory, "offers.json");
const schedulerFile = path.join(dataDirectory, "scheduler.json");
const port = Number(process.env.PORT ?? 8000);
const hours = (process.env.POST_HOURS ?? "9,14,19")
  .split(",")
  .map((value) => Number(value.trim()))
  .filter((value) => Number.isInteger(value) && value >= 0 && value <= 23);
const timeZone = process.env.POST_TIME_ZONE ?? "America/Sao_Paulo";
const maxBodyBytes = 16_384;

let offers = [];
let schedulerState = { processedSlots: [] };
let writeChain = Promise.resolve();
let schedulerBusy = false;
const publishingOffers = new Set();

const staticFiles = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/admin", ["admin.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/admin.js", ["admin.js", "text/javascript; charset=utf-8"]],
]);

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

function persistJson(file, value) {
  const snapshot = JSON.stringify(value, null, 2);
  const write = async () => {
    const temporaryFile = `${file}.tmp`;
    await writeFile(temporaryFile, snapshot, { mode: 0o600 });
    await rename(temporaryFile, file);
  };
  writeChain = writeChain.then(write, write);
  return writeChain;
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(value));
}

function sendError(response, status, message) {
  sendJson(response, status, { error: message });
}

async function readRequestJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > maxBodyBytes) {
      const error = new Error("A solicitação excede o limite permitido.");
      error.statusCode = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("O corpo da solicitação precisa ser JSON válido.");
    error.statusCode = 400;
    throw error;
  }
}

function isAdmin(request) {
  const expected = process.env.ADMIN_TOKEN ?? "";
  const authorization = request.headers.authorization ?? "";
  if (!/^Bearer\s+/i.test(authorization)) return false;
  const received = authorization.replace(/^Bearer\s+/i, "");
  const expectedBytes = Buffer.from(expected);
  const receivedBytes = Buffer.from(received);
  if (expectedBytes.length < 24 || receivedBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(receivedBytes, expectedBytes);
}

function requireAdmin(request, response) {
  if (isAdmin(request)) return true;
  sendError(response, 401, "Acesso administrativo não autorizado.");
  return false;
}

function publicOffer(offer) {
  return {
    id: offer.id,
    title: offer.title,
    category: offer.category,
    marketplace: offer.marketplace,
    affiliateUrl: offer.affiliateUrl,
    imageUrl: offer.imageUrl,
    description: offer.description,
    price: offer.price,
    publishedAt: offer.publishedAt,
  };
}

function configStatus() {
  const recipients = parseWhatsAppRecipients();
  return {
    postingEnabled: process.env.POSTING_ENABLED === "true",
    publicUrlConfigured: Boolean(process.env.PUBLIC_BASE_URL),
    adminTokenConfigured: (process.env.ADMIN_TOKEN ?? "").length >= 24,
    instagramConfigured: Boolean(
      process.env.META_ACCESS_TOKEN && process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID,
    ),
    whatsappConfigured: Boolean(
      process.env.META_ACCESS_TOKEN &&
        process.env.WHATSAPP_PHONE_NUMBER_ID &&
        process.env.WHATSAPP_TEMPLATE_NAME &&
        recipients.length > 0 &&
        recipients.every((recipient) => /^\d{8,15}$/.test(recipient)) &&
        process.env.WHATSAPP_OPT_IN_CONFIRMED === "true",
    ),
    whatsappRecipientCount: recipients.length,
    schedule: hours,
    timeZone,
  };
}

function parseWhatsAppRecipients() {
  return (process.env.WHATSAPP_RECIPIENTS ?? "")
    .split(",")
    .map((recipient) => recipient.trim().replace(/^\+/, ""))
    .filter(Boolean);
}

function validatePublishConfig() {
  const status = configStatus();
  if (!process.env.POSTING_ENABLED || process.env.POSTING_ENABLED !== "true") {
    throw new Error("Publicação automática está desativada. Configure POSTING_ENABLED=true.");
  }
  if (!process.env.PUBLIC_BASE_URL) throw new Error("Configure PUBLIC_BASE_URL.");
  let publicUrl;
  try {
    publicUrl = new URL(process.env.PUBLIC_BASE_URL);
  } catch {
    throw new Error("PUBLIC_BASE_URL precisa ser uma URL HTTPS válida.");
  }
  if (publicUrl.protocol !== "https:") throw new Error("PUBLIC_BASE_URL precisa usar HTTPS.");
  if (!status.adminTokenConfigured) throw new Error("Configure um ADMIN_TOKEN forte antes de publicar.");
  if (!status.instagramConfigured) throw new Error("Configure as credenciais de publicação do Instagram.");
  if (!status.whatsappConfigured) {
    throw new Error(
      "Configure a API do WhatsApp, um modelo de marketing aprovado, destinatários inscritos e confirme o opt-in.",
    );
  }
  if (hours.length === 0) throw new Error("POST_HOURS precisa conter ao menos um horário válido.");
  if (!/^v\d+\.\d+$/.test(process.env.META_GRAPH_API_VERSION ?? "v24.0")) {
    throw new Error("META_GRAPH_API_VERSION precisa ter o formato vN.N.");
  }
}

async function readApiResponse(response, serviceName) {
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${serviceName} retornou uma resposta inválida (${response.status}).`);
  }
  if (!response.ok || payload.error) {
    const detail = payload.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`${serviceName}: ${detail}`);
  }
  return payload;
}

function metaBaseUrl() {
  const version = process.env.META_GRAPH_API_VERSION ?? "v24.0";
  return `https://graph.facebook.com/${version}`;
}

async function publishInstagram(offer) {
  const token = process.env.META_ACCESS_TOKEN;
  const accountId = process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID;
  const baseUrl = metaBaseUrl();
  const caption = buildInstagramCaption(offer);
  const createBody = new URLSearchParams({
    image_url: offer.imageUrl,
    caption,
    access_token: token,
  });
  const creationResponse = await fetch(`${baseUrl}/${accountId}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: createBody,
  });
  const container = await readApiResponse(creationResponse, "Instagram");
  if (typeof container.id !== "string") throw new Error("Instagram não retornou o identificador da publicação.");

  const publishBody = new URLSearchParams({
    creation_id: container.id,
    access_token: token,
  });
  const publishResponse = await fetch(`${baseUrl}/${accountId}/media_publish`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: publishBody,
  });
  const published = await readApiResponse(publishResponse, "Instagram");
  if (typeof published.id !== "string") throw new Error("Instagram não confirmou a publicação.");
  return published.id;
}

function recipientHash(recipient) {
  return createHmac("sha256", process.env.ADMIN_TOKEN).update(recipient).digest("hex");
}

async function publishWhatsAppRecipient(offer, recipient) {
  const version = process.env.META_GRAPH_API_VERSION ?? "v24.0";
  const endpoint = `https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: recipient,
    type: "template",
    template: {
      name: process.env.WHATSAPP_TEMPLATE_NAME,
      language: { code: process.env.WHATSAPP_TEMPLATE_LANGUAGE ?? "pt_BR" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: offer.title },
            { type: "text", text: formatPrice(offer.price) },
            { type: "text", text: offer.affiliateUrl },
          ],
        },
      ],
    },
  };
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.META_ACCESS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  await readApiResponse(response, "WhatsApp");
}

async function publishOffer(offer) {
  if (publishingOffers.has(offer.id)) {
    throw new Error("Esta oferta já está sendo publicada.");
  }
  publishingOffers.add(offer.id);
  try {
    await publishOfferToChannels(offer);
  } finally {
    publishingOffers.delete(offer.id);
  }
}

async function publishOfferToChannels(offer) {
  validatePublishConfig();
  offer.delivery ??= { instagram: null, whatsappSent: [] };
  offer.delivery.whatsappSent ??= [];

  if (!offer.delivery.instagram) {
    const publishedId = await publishInstagram(offer);
    offer.delivery.instagram = { publishedId, at: new Date().toISOString() };
    offer.lastError = null;
    await persistJson(offersFile, offers);
  }

  const sentHashes = new Set(offer.delivery.whatsappSent);
  for (const recipient of parseWhatsAppRecipients()) {
    const hash = recipientHash(recipient);
    if (sentHashes.has(hash)) continue;
    await publishWhatsAppRecipient(offer, recipient);
    offer.delivery.whatsappSent.push(hash);
    sentHashes.add(hash);
    offer.lastError = null;
    await persistJson(offersFile, offers);
  }

  const recipientCount = parseWhatsAppRecipients().length;
  if (!offer.delivery.instagram || offer.delivery.whatsappSent.length < recipientCount) {
    throw new Error("A publicação ficou incompleta; os canais concluídos não serão repetidos.");
  }
  offer.status = "published";
  offer.publishedAt = new Date().toISOString();
  offer.lastError = null;
  await persistJson(offersFile, offers);
  return offer;
}

async function runSchedulerTick(now = new Date()) {
  if (schedulerBusy || process.env.POSTING_ENABLED !== "true") return;
  const slot = getScheduledSlot(now, hours, timeZone);
  if (!slot || schedulerState.processedSlots.includes(slot)) return;
  const offer = offers.find((candidate) => candidate.status === "queued");
  if (!offer) {
    schedulerState.processedSlots.push(slot);
    schedulerState.processedSlots = schedulerState.processedSlots.slice(-100);
    await persistJson(schedulerFile, schedulerState);
    return;
  }

  schedulerBusy = true;
  schedulerState.processedSlots.push(slot);
  schedulerState.processedSlots = schedulerState.processedSlots.slice(-100);
  try {
    await persistJson(schedulerFile, schedulerState);
    await publishOffer(offer);
    console.info(`Oferta ${offer.id} publicada.`);
  } catch (error) {
    offer.lastError = error.message;
    await persistJson(offersFile, offers);
    console.error(`Falha ao publicar oferta ${offer.id}: ${error.message}`);
  } finally {
    schedulerBusy = false;
  }
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);
  const { pathname } = url;

  if (request.method === "GET" && pathname === "/api/status") {
    return sendJson(response, 200, configStatus());
  }

  if (request.method === "GET" && pathname === "/api/offers") {
    const published = offers
      .filter((offer) => offer.status === "published")
      .map(publicOffer)
      .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt));
    return sendJson(response, 200, { offers: published });
  }

  if (request.method === "GET" && pathname.startsWith("/offer/")) {
    const id = pathname.slice("/offer/".length);
    const offer = offers.find((candidate) => candidate.id === id && candidate.status === "published");
    if (!offer) return sendError(response, 404, "Oferta não encontrada.");
    response.writeHead(302, { Location: offer.affiliateUrl, "Cache-Control": "no-store" });
    return response.end();
  }

  if (request.method === "GET" && pathname === "/api/admin/offers") {
    if (!requireAdmin(request, response)) return;
    return sendJson(response, 200, {
      offers: offers.map(({ delivery, ...offer }) => ({
        ...offer,
        delivery: {
          instagram: Boolean(delivery?.instagram),
          whatsappSentCount: delivery?.whatsappSent?.length ?? 0,
        },
      })),
    });
  }

  if (request.method === "POST" && pathname === "/api/admin/offers") {
    if (!requireAdmin(request, response)) return;
    const body = await readRequestJson(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return sendError(response, 400, "O corpo precisa conter uma oferta em formato de objeto.");
    }
    const { errors, offer: validated } = validateOffer(body);
    if (errors.length > 0) return sendJson(response, 400, { errors });

    const offer = {
      ...validated,
      id: randomUUID(),
      status: "queued",
      createdAt: new Date().toISOString(),
      publishedAt: null,
      delivery: { instagram: null, whatsappSent: [] },
      lastError: null,
    };
    offers.push(offer);
    await persistJson(offersFile, offers);
    return sendJson(response, 201, { offer: { id: offer.id, status: offer.status } });
  }

  const publishMatch = pathname.match(/^\/api\/admin\/offers\/([0-9a-f-]+)\/publish$/i);
  if (request.method === "POST" && publishMatch) {
    if (!requireAdmin(request, response)) return;
    const offer = offers.find((candidate) => candidate.id === publishMatch[1]);
    if (!offer) return sendError(response, 404, "Oferta não encontrada.");
    if (offer.status === "published") return sendError(response, 409, "Esta oferta já foi publicada.");
    try {
      await publishOffer(offer);
      return sendJson(response, 200, { status: offer.status });
    } catch (error) {
      offer.lastError = error.message;
      await persistJson(offersFile, offers);
      return sendError(response, 502, error.message);
    }
  }

  if (request.method === "GET" && staticFiles.has(pathname)) {
    const [filename, contentType] = staticFiles.get(pathname);
    try {
      const contents = await readFile(path.join(root, filename));
      response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
      });
      return response.end(contents);
    } catch (error) {
      console.error(`Não foi possível servir ${filename}: ${error.message}`);
      return sendError(response, 500, "Não foi possível carregar a página.");
    }
  }

  return sendError(response, 404, "Rota não encontrada.");
}

await mkdir(dataDirectory, { recursive: true });
offers = await readJson(offersFile, []);
schedulerState = await readJson(schedulerFile, { processedSlots: [] });
if (!Array.isArray(offers) || !Array.isArray(schedulerState.processedSlots)) {
  throw new Error("Os arquivos locais de ofertas ou agendamento têm formato inválido.");
}
try {
  await readFile(offersFile);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await persistJson(offersFile, offers);
}

const server = createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    console.error(`Erro na solicitação: ${error.message}`);
    if (!response.headersSent) sendError(response, error.statusCode ?? 500, error.message);
    else response.destroy();
  });
});

server.listen(port, "0.0.0.0", () => {
  console.info(`Busca Certa disponível em http://localhost:${port}`);
});

setInterval(() => {
  runSchedulerTick().catch((error) => console.error(`Erro no agendador: ${error.message}`));
}, 30_000).unref();
