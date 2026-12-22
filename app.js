const searchForm = document.querySelector("#search-form");
const queryInput = document.querySelector("#product-query");
const resultsSection = document.querySelector("#results-section");
const resultCards = document.querySelector("#result-cards");
const searchSummary = document.querySelector("#search-summary");
const resultsTitle = document.querySelector("#results-title");

const stores = {
  shopee: {
    name: "Shopee",
    preposition: "na",
    description: "Veja produtos, ofertas e avaliações disponíveis na Shopee.",
    buildUrl: (query) => `https://shopee.com.br/search?keyword=${encodeURIComponent(query)}`,
  },
  mercadolivre: {
    name: "Mercado Livre",
    preposition: "no",
    description: "Confira anúncios e opções de entrega no Mercado Livre.",
    buildUrl: (query) => {
      const slug = query.replaceAll("/", " ").trim().replace(/\s+/g, "-");
      return `https://lista.mercadolivre.com.br/${encodeURIComponent(slug)}`;
    },
  },
  temu: {
    name: "Temu",
    preposition: "na",
    description: "Explore ofertas e produtos variados disponíveis na Temu.",
    buildUrl: (query) => `https://www.temu.com/br/search_result.html?search_key=${encodeURIComponent(query)}`,
  },
  shein: {
    name: "Shein",
    preposition: "na",
    description: "Veja opções, avaliações e preços disponíveis na Shein.",
    buildUrl: (query) => `https://br.shein.com/pdsearch/${encodeURIComponent(query)}/`,
  },
};

function getSelectedStores() {
  const selection = searchForm.elements.store.value;
  return selection === "both" ? Object.keys(stores) : [selection];
}

function renderResults(query) {
  const selectedStores = getSelectedStores();
  const trimmedQuery = query.trim();
  const storeNames = selectedStores.map((storeKey) => stores[storeKey].name);
  const firstStore = stores[selectedStores[0]];

  resultsTitle.textContent =
    selectedStores.length > 1
      ? "Escolha onde continuar"
      : `Continuar ${firstStore.preposition} ${firstStore.name}`;

  searchSummary.textContent =
    selectedStores.length > 1
      ? `Busca por “${trimmedQuery}” em todas as lojas.`
      : `Busca por “${trimmedQuery}” ${firstStore.preposition} ${storeNames[0]}.`;

  resultCards.replaceChildren(
    ...selectedStores.map((storeKey) => {
      const store = stores[storeKey];
      const card = document.createElement("article");
      card.className = "result-card";

      const name = document.createElement("h3");
      name.className = "store-name";
      name.textContent = store.name;

      const description = document.createElement("p");
      description.className = "store-description";
      description.textContent = store.description;

      const link = document.createElement("a");
      link.className = "result-link";
      link.href = store.buildUrl(trimmedQuery);
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.append("Ver resultados ", Object.assign(document.createElement("span"), { textContent: "↗" }));

      card.append(name, description, link);
      return card;
    }),
  );

  resultsSection.hidden = false;
  resultsSection.scrollIntoView({ behavior: "smooth", block: "start" });
}

searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!searchForm.reportValidity()) return;
  renderResults(queryInput.value);
});

document.querySelectorAll(".suggestion").forEach((button) => {
  button.addEventListener("click", () => {
    queryInput.value = button.dataset.query;
    renderResults(queryInput.value);
  });
});

searchForm.querySelectorAll('input[name="store"]').forEach((radio) => {
  radio.addEventListener("change", () => {
    if (!resultsSection.hidden && queryInput.value.trim().length >= 2) {
      renderResults(queryInput.value);
    }
  });
});