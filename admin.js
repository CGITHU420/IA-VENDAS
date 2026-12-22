const tokenInput = document.querySelector("#admin-token");
const offerForm = document.querySelector("#offer-form");
const connectionStatus = document.querySelector("#connection-status");
const formMessage = document.querySelector("#form-message");
const offersContainer = document.querySelector("#admin-offers");
const queueEmpty = document.querySelector("#queue-empty");

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.admin ? { Authorization: `Bearer ${tokenInput.value}` } : {}),
      ...options.headers,
    },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? result.errors?.join(" ") ?? "A solicitação falhou.");
  return result;
}

function showOffer(offer) {
  const card = document.createElement("article");
  card.className = "admin-offer";

  const title = document.createElement("h3");
  title.textContent = offer.title;
  const details = document.createElement("p");
  details.textContent = `${offer.marketplace === "shopee" ? "Shopee" : "Mercado Livre"} · ${offer.category} · R$ ${Number(offer.price).toFixed(2)}`;
  const status = document.createElement("p");
  status.className = "admin-help";
  status.textContent = `Status: ${offer.status} · Instagram: ${offer.delivery.instagram ? "publicado" : "pendente"} · WhatsApp: ${offer.delivery.whatsappSentCount} destinatário(s) enviados`;

  card.append(title, details, status);
  if (offer.lastError) {
    const error = document.createElement("p");
    error.className = "admin-error";
    error.textContent = `Último erro: ${offer.lastError}`;
    card.append(error);
  }

  if (offer.status === "queued") {
    const publishButton = document.createElement("button");
    publishButton.className = "secondary-button";
    publishButton.type = "button";
    publishButton.textContent = "Publicar agora";
    publishButton.addEventListener("click", async () => {
      publishButton.disabled = true;
      try {
        await requestJson(`/api/admin/offers/${offer.id}/publish`, {
          method: "POST",
          admin: true,
        });
        await loadOffers();
      } catch (error) {
        setMessage(formMessage, error.message, true);
        publishButton.disabled = false;
      }
    });
    card.append(publishButton);
  }
  return card;
}

function setMessage(element, text, isError = false) {
  element.textContent = text;
  element.classList.toggle("is-error", isError);
}

async function loadOffers() {
  const { offers } = await requestJson("/api/admin/offers", { admin: true });
  offersContainer.replaceChildren(...offers.map(showOffer));
  queueEmpty.hidden = offers.length > 0;
  if (offers.length === 0) queueEmpty.textContent = "Ainda não há ofertas cadastradas.";
}

document.querySelector("#load-offers").addEventListener("click", async () => {
  try {
    await loadOffers();
    setMessage(formMessage, "Fila carregada.");
  } catch (error) {
    setMessage(formMessage, error.message, true);
  }
});

document.querySelector("#refresh-offers").addEventListener("click", async () => {
  try {
    await loadOffers();
  } catch (error) {
    setMessage(formMessage, error.message, true);
  }
});

offerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!offerForm.reportValidity()) return;
  const form = new FormData(offerForm);
  const offer = Object.fromEntries(form.entries());
  try {
    await requestJson("/api/admin/offers", {
      method: "POST",
      admin: true,
      body: JSON.stringify(offer),
    });
    offerForm.reset();
    setMessage(formMessage, "Oferta adicionada à fila.");
    await loadOffers();
  } catch (error) {
    setMessage(formMessage, error.message, true);
  }
});

async function loadConnectionStatus() {
  try {
    const status = await requestJson("/api/status");
    const channels = [
      `Instagram ${status.instagramConfigured ? "configurado" : "não configurado"}`,
      `WhatsApp ${status.whatsappConfigured ? "configurado" : "não configurado"}`,
      `Token do painel ${status.adminTokenConfigured ? "configurado" : "não configurado"}`,
      `URL pública ${status.publicUrlConfigured ? "configurada" : "não configurada"}`,
    ];
    const scheduler = status.postingEnabled
      ? `Agendamento ativo: ${status.schedule.join("h, ")}h (${status.timeZone}).`
      : "Agendamento desativado até POSTING_ENABLED=true no servidor.";
    connectionStatus.textContent = `${channels.join(" · ")}. ${scheduler}`;
  } catch (error) {
    setMessage(connectionStatus, `Não foi possível verificar as conexões: ${error.message}`, true);
  }
}

loadConnectionStatus();
