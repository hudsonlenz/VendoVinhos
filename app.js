const { createClient } = supabase;
const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = id => document.getElementById(id);

// ---------- Utilidades ----------
const esc = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Ignora acentos e maiúsculas, para "cuvee" encontrar "Cuvée"
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const formatPrice = price => `R$ ${Number(price).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const roundPrice = price => `R$ ${Math.round(price).toLocaleString("pt-BR")}`;
const icon = name => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"/></svg>`;

// "N/A" é como a equipe marca vinhos sem safra
function vintageOf(w) {
  const v = (w.vintage || "").trim();
  return /^(n\/?a|-)?$/i.test(v) ? "" : v;
}

const wineLabel = w => [w.name.trim(), vintageOf(w)].filter(Boolean).join(" ");

// Lista de fotos, com fallback para a coluna antiga image_url
function getImages(w) {
  if (Array.isArray(w.image_urls) && w.image_urls.length > 0) return w.image_urls;
  return w.image_url ? [w.image_url] : [];
}

let toastTimer;
function showToast(msg) {
  const toast = $("toast");
  toast.textContent = msg;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3200);
}

// ---------- WhatsApp ----------
const whatsappLink = message => `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
const orderLink = w =>
  whatsappLink(`Olá! Quero pedir o vinho ${wineLabel(w)} (${formatPrice(w.price)}). Ainda está disponível?`);

document.querySelectorAll(".js-whatsapp").forEach(a => {
  a.href = whatsappLink("Olá! Vim pelo site VendoVinhos e quero ajuda para escolher um vinho.");
});
document.querySelectorAll(".js-phone").forEach(el => {
  el.textContent = WHATSAPP_NUMBER.replace(/^55(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
});

// ---------- Tema claro/escuro ----------
$("themeToggle").addEventListener("click", () => {
  const root = document.documentElement;
  const current = root.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  root.dataset.theme = current === "dark" ? "light" : "dark";
  try { localStorage.setItem("vendovinhos-theme", root.dataset.theme); } catch { /* navegação privada */ }
});

// ---------- Janelas ----------
document.querySelectorAll("dialog").forEach(dialog => {
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
});
// Clicar fora fecha as janelas em que não há nada digitado a perder
["detail", "loginModal"].forEach(id => {
  let pressedOutside = false;
  $(id).addEventListener("pointerdown", e => { pressedOutside = e.target === $(id); });
  $(id).addEventListener("click", e => { if (pressedOutside && e.target === $(id)) $(id).close(); });
});

// ---------- Catálogo ----------
let wines = [];
let currentUser = null;
let activeCategory = "Todos";
let loadState = "loading"; // loading | ready | error

const grid = $("wineGrid");
const searchInput = $("searchInput");
const filterChips = $("filterChips");
const sortSelect = $("sortSelect");
const addWineBtn = $("addWineBtn");

const visibleWines = () => currentUser ? wines : wines.filter(w => w.stock > 0 && !w.hidden);
const categories = () => [...new Set(visibleWines().map(w => w.category))];

async function loadWines() {
  const { data, error } = await client
    .from("wines")
    .select("*")
    .order("sort_order", { ascending: true });

  if (error) console.error(error);
  loadState = error ? "error" : "ready";
  if (!error) wines = data;
  renderAll();
  if (!error) syncDetailWithUrl();
}

function renderAll() {
  buildFilterChips();
  renderHero();
  renderGrid();
}

function renderHero() {
  const list = visibleWines();
  if (loadState !== "ready" || list.length === 0) return;
  const prices = list.map(w => Number(w.price));
  const min = roundPrice(Math.min(...prices));
  const max = roundPrice(Math.max(...prices));
  const count = list.length === 1 ? "1 rótulo disponível" : `${list.length} rótulos disponíveis`;
  $("heroSummary").textContent =
    `${count}, ${min === max ? `por ${min}` : `de ${min} a ${max}`}. Toque em Pedir e a conversa já abre com o nome do vinho escrito.`;

  // A garrafa some da abertura quando o vinho sai do catálogo
  document.querySelectorAll(".hero-bottle").forEach(a => {
    a.classList.toggle("hidden", !list.some(w => w.id === a.dataset.wine));
  });
}

function buildFilterChips() {
  const list = visibleWines();
  const names = categories();
  if (activeCategory !== "Todos" && !names.includes(activeCategory)) activeCategory = "Todos";
  const count = c => c === "Todos" ? list.length : list.filter(w => w.category === c).length;
  filterChips.innerHTML = list.length === 0 ? "" : ["Todos", ...names].map(c => `
    <button type="button" class="chip" data-cat="${esc(c)}" aria-pressed="${c === activeCategory}">
      ${esc(c)} <span>${count(c)}</span>
    </button>`).join("");
}

filterChips.addEventListener("click", e => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  activeCategory = chip.dataset.cat;
  filterChips.querySelectorAll(".chip").forEach(c => c.setAttribute("aria-pressed", c === chip));
  chip.scrollIntoView({ block: "nearest", inline: "center" });
  renderGrid();
  scrollToResults();
});

// Com a barra presa no topo, um filtro novo precisa mostrar o começo da lista
function scrollToResults() {
  const top = $("catalogo").getBoundingClientRect().top;
  if (top < 0) window.scrollBy({ top });
}

function filteredWines() {
  const words = normalize(searchInput.value).split(/\s+/).filter(Boolean);
  const list = visibleWines().filter(w => {
    if (activeCategory !== "Todos" && w.category !== activeCategory) return false;
    const text = normalize([w.name, vintageOf(w), w.category, w.description].join(" "));
    return words.every(word => text.includes(word));
  });
  const order = {
    menor: (a, b) => a.price - b.price,
    maior: (a, b) => b.price - a.price,
    nome: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
  }[sortSelect.value];
  return order ? list.sort(order) : list;
}

function renderGrid() {
  const count = $("resultCount");
  grid.setAttribute("aria-busy", loadState === "loading");

  if (loadState === "loading") {
    count.textContent = "Carregando os vinhos…";
    grid.innerHTML = `<div class="card skeleton" aria-hidden="true"><div class="photo"></div><i></i><i></i></div>`.repeat(8);
    return;
  }

  if (loadState === "error") {
    count.textContent = "";
    grid.innerHTML = `
      <div class="empty">
        <h2>Não foi possível carregar os vinhos</h2>
        <p>Confira sua conexão e tente de novo, ou peça a lista pelo WhatsApp.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-solid" data-action="retry">Tentar de novo</button>
          <a class="btn btn-wa" target="_blank" rel="noopener" href="${whatsappLink("Olá! O catálogo do site não abriu para mim. Quais vinhos estão disponíveis?")}">${icon("wa")}Pedir a lista</a>
        </div>
      </div>`;
    return;
  }

  const list = filteredWines();
  if (list.length === 0) {
    const term = searchInput.value.trim();
    count.textContent = "Nenhum vinho encontrado";
    grid.innerHTML = visibleWines().length === 0 ? `
      <div class="empty">
        <h2>Nenhum vinho disponível agora</h2>
        <p>Chame no WhatsApp para saber quando chegam as próximas garrafas.</p>
      </div>` : `
      <div class="empty">
        <h2>${term ? `Nada por aqui com “${esc(term)}”` : "Nada por aqui com esse filtro"}</h2>
        <p>Veja todos os rótulos ou pergunte direto para a gente.</p>
        <div class="empty-actions">
          <button type="button" class="btn btn-solid" data-action="clear">Ver todos os vinhos</button>
          ${term ? `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(whatsappLink(`Olá! Procurei por "${term}" no site e não encontrei. Vocês conseguem esse vinho?`))}">${icon("wa")}Perguntar no WhatsApp</a>` : ""}
        </div>
      </div>`;
    return;
  }

  count.textContent = list.length === 1 ? "1 vinho" : `${list.length} vinhos`;
  grid.innerHTML = list.map(renderCard).join("");
}

function renderCard(w, index) {
  const isOut = w.stock <= 0;
  const images = getImages(w);
  const label = esc(wineLabel(w));
  const meta = [w.category, vintageOf(w)].filter(Boolean).map(esc).join(", ");

  // Estoque e visibilidade só aparecem para quem está logado
  const badges = currentUser ? [
    isOut && "Esgotado",
    !isOut && w.stock <= 2 && "Últimas unidades",
    w.hidden && "Oculto do público",
  ].filter(Boolean).map(b => `<span>${b}</span>`).join("") : "";

  const actions = currentUser ? `
    <div class="staff">
      <span class="stock">Estoque: ${esc(w.stock)}</span>
      <button type="button" class="btn btn-solid" data-action="sell" ${isOut ? "disabled" : ""}>${isOut ? "Sem estoque" : "Marcar venda"}</button>
      <button type="button" class="btn btn-line" data-action="edit" aria-label="Editar ${label}">Editar</button>
      <button type="button" class="btn btn-line btn-icon" data-action="visibility"
        aria-label="${w.hidden ? "Mostrar ao público" : "Esconder do público"}" title="${w.hidden ? "Mostrar ao público" : "Esconder do público"}">${icon(w.hidden ? "eye-off" : "eye")}</button>
    </div>` : `
    <a class="btn btn-wa" href="${esc(orderLink(w))}" target="_blank" rel="noopener" aria-label="Pedir ${label} pelo WhatsApp">${icon("wa")}Pedir</a>`;

  return `
  <article class="card${currentUser && (isOut || w.hidden) ? " is-off" : ""}" data-id="${esc(w.id)}">
    <div class="photo">
      ${images.length > 0
        ? `<img src="${esc(images[0])}" alt="" width="400" height="600" decoding="async" ${index < 4 ? "" : `loading="lazy"`}>`
        : `<svg class="no-photo" aria-hidden="true"><use href="#i-bottle"/></svg>`}
      ${badges ? `<div class="badges">${badges}</div>` : ""}
    </div>
    <h3><button type="button" class="open" data-action="open">${esc(w.name)}</button></h3>
    <p class="meta">${meta}</p>
    <p class="desc">${esc(w.description)}</p>
    <p class="price">${formatPrice(w.price)}</p>
    ${actions}
  </article>`;
}

grid.addEventListener("click", e => {
  const action = e.target.closest("[data-action]")?.dataset.action;
  if (!action) return;
  if (action === "retry") {
    loadState = "loading";
    renderGrid();
    loadWines();
    return;
  }
  if (action === "clear") {
    searchInput.value = "";
    activeCategory = "Todos";
    buildFilterChips();
    renderGrid();
    return;
  }
  const wine = wines.find(w => w.id === e.target.closest(".card").dataset.id);
  if (!wine) return;
  if (action === "open") goToWine(wine);
  if (action === "sell") openSaleModal(wine);
  if (action === "edit") openEditModal(wine);
  if (action === "visibility") toggleHidden(wine);
});

searchInput.addEventListener("input", () => { renderGrid(); scrollToResults(); });
sortSelect.addEventListener("change", () => { renderGrid(); scrollToResults(); });

async function toggleHidden(wine) {
  const newHidden = !wine.hidden;
  const { error } = await client
    .from("wines")
    .update({ hidden: newHidden })
    .eq("id", wine.id);

  if (error) {
    showToast("Erro ao atualizar visibilidade.");
    console.error(error);
    return;
  }
  wine.hidden = newHidden;
  renderAll();
  showToast(newHidden ? "Anúncio escondido do público." : "Anúncio visível para o público novamente.");
}

// ---------- Detalhes do vinho ----------
// Cada vinho tem um endereço próprio (#vinho-<id>): dá para compartilhar,
// e o botão voltar do celular fecha a janela em vez de sair do site.
const detail = $("detail");
const detailImg = $("detailImg");
const detailStage = $("detailStage");
const detailThumbs = $("detailThumbs");
const WINE_HASH = "#vinho-";

let galleryImages = [];
let galleryIndex = 0;

// Estado do zoom
let zoomScale = 1;
let panX = 0;
let panY = 0;

function goToWine(wine) {
  history.pushState({ fromSite: true }, "", WINE_HASH + wine.id);
  openDetail(wine);
}

function syncDetailWithUrl() {
  const id = location.hash.startsWith(WINE_HASH) ? location.hash.slice(WINE_HASH.length) : null;
  const wine = id && visibleWines().find(w => w.id === id);
  if (wine) {
    openDetail(wine);
  } else if (detail.open) {
    detail.close();
  } else if (id && loadState === "ready") {
    history.replaceState(null, "", location.pathname + location.search);
    showToast("Esse vinho não está mais disponível.");
  }
}
window.addEventListener("popstate", syncDetailWithUrl);

document.querySelectorAll(".hero-bottle").forEach(a => a.addEventListener("click", e => {
  const wine = visibleWines().find(w => w.id === a.dataset.wine);
  e.preventDefault();
  if (wine) goToWine(wine);
}));

function openDetail(wine) {
  galleryImages = getImages(wine);
  galleryIndex = 0;
  detailImg.alt = `Garrafa de ${wineLabel(wine)}`;
  detail.classList.toggle("no-image", galleryImages.length === 0);
  detailThumbs.innerHTML = galleryImages.length < 2 ? "" : galleryImages
    .map((src, i) => `<button type="button" data-index="${i}" aria-label="Foto ${i + 1}"><img src="${esc(src)}" alt=""></button>`)
    .join("");
  showImage(0);

  $("detailName").textContent = wine.name;
  $("detailMeta").textContent = [wine.category, vintageOf(wine) && `safra ${vintageOf(wine)}`].filter(Boolean).join(", ");
  $("detailDesc").textContent = wine.description || "";
  $("detailPrice").textContent = formatPrice(wine.price);
  const available = wine.stock > 0;
  $("detailWhatsapp").classList.toggle("hidden", !available);
  detail.querySelector(".hint").textContent = available ? "A mensagem já vai com o nome do vinho e o preço." : "Esgotado no momento.";
  $("detailWhatsapp").href = orderLink(wine);
  if (!detail.open) detail.showModal();
  detail.querySelector(".detail-info").scrollTop = 0;
}

detail.addEventListener("close", () => {
  detailImg.removeAttribute("src");
  galleryImages = [];
  if (!location.hash.startsWith(WINE_HASH)) return;
  if (history.state?.fromSite) history.back();
  else history.replaceState(null, "", location.pathname + location.search);
});

function showImage(index) {
  const total = galleryImages.length;
  resetZoom();
  $("detailPrev").classList.toggle("hidden", total < 2);
  $("detailNext").classList.toggle("hidden", total < 2);
  if (total === 0) return;
  galleryIndex = (index + total) % total;
  detailImg.src = galleryImages[galleryIndex];
  detailThumbs.querySelectorAll("button").forEach((b, i) => b.setAttribute("aria-current", i === galleryIndex));
}
const nextImage = () => showImage(galleryIndex + 1);
const prevImage = () => showImage(galleryIndex - 1);

$("detailNext").addEventListener("click", nextImage);
$("detailPrev").addEventListener("click", prevImage);
detailThumbs.addEventListener("click", e => {
  const thumb = e.target.closest("button");
  if (thumb) showImage(Number(thumb.dataset.index));
});
detail.addEventListener("keydown", e => {
  if (zoomScale !== 1 || galleryImages.length < 2) return;
  if (e.key === "ArrowRight") nextImage();
  if (e.key === "ArrowLeft") prevImage();
});

// ---------- Zoom ----------
const ZOOM_LEVEL = 2.4;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3.5;

function applyImgTransform() {
  detailImg.style.transform = `translate(${panX}px, ${panY}px) scale(${zoomScale})`;
  detailImg.classList.toggle("is-zoomed", zoomScale > 1);
}

function resetZoom() {
  zoomScale = 1;
  panX = 0;
  panY = 0;
  detailImg.style.transition = "none";
  applyImgTransform();
}

function clampPan() {
  // Limita o quanto dá pra arrastar a imagem ampliada pra fora da área visível
  const stageRect = detailStage.getBoundingClientRect();
  const maxX = (stageRect.width * (zoomScale - 1)) / 2;
  const maxY = (stageRect.height * (zoomScale - 1)) / 2;
  panX = Math.max(-maxX, Math.min(maxX, panX));
  panY = Math.max(-maxY, Math.min(maxY, panY));
}

// Roda do mouse ajusta o zoom aos poucos
detailImg.addEventListener("wheel", (e) => {
  e.preventDefault();
  const delta = e.deltaY < 0 ? 0.25 : -0.25;
  zoomScale = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoomScale + delta));
  if (zoomScale === 1) { panX = 0; panY = 0; }
  clampPan();
  detailImg.style.transition = "transform 0.12s ease";
  applyImgTransform();
}, { passive: false });

// Arrastar (mouse e touch): navega entre fotos quando normal, arrasta a imagem quando ampliada
let dragStartX = null;
let dragStartY = null;
let dragging = false;
let dragMoved = false;
let panStartX = 0;
let panStartY = 0;

detailStage.addEventListener("pointerdown", (e) => {
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  panStartX = panX;
  panStartY = panY;
  dragging = true;
  dragMoved = false;
  detailImg.style.transition = "none";
  if (zoomScale > 1) detailImg.classList.add("is-panning");
  // Mantém o arrasto funcionando mesmo se o mouse sair da área da foto
  detailStage.setPointerCapture(e.pointerId);
});

detailStage.addEventListener("pointermove", (e) => {
  if (!dragging || dragStartX === null) return;
  const deltaX = e.clientX - dragStartX;
  const deltaY = e.clientY - dragStartY;
  if (Math.abs(deltaX) > 4 || Math.abs(deltaY) > 4) dragMoved = true;

  if (zoomScale > 1) {
    panX = panStartX + deltaX;
    panY = panStartY + deltaY;
    clampPan();
    applyImgTransform();
  } else if (galleryImages.length > 1) {
    detailImg.style.transform = `translateX(${deltaX}px)`;
  }
});

function endDrag(e) {
  if (!dragging || dragStartX === null) return;
  const deltaX = e.clientX - dragStartX;
  dragging = false;
  dragStartX = null;
  detailImg.classList.remove("is-panning");
  detailImg.style.transition = "transform 0.2s ease";
  if (e.pointerId !== undefined && detailStage.hasPointerCapture(e.pointerId)) {
    detailStage.releasePointerCapture(e.pointerId);
  }

  if (zoomScale > 1) {
    return; // já ficou na posição arrastada, sem trocar de foto
  }

  if (galleryImages.length > 1 && Math.abs(deltaX) > 60) {
    deltaX < 0 ? nextImage() : prevImage();
  } else {
    detailImg.style.transform = "translateX(0px)";
  }
}

detailStage.addEventListener("pointerup", endDrag);
detailStage.addEventListener("pointerleave", (e) => {
  if (dragging) endDrag(e);
});

// Clique simples (sem arrastar) alterna o zoom
detailStage.addEventListener("click", () => {
  if (dragMoved) return;
  detailImg.style.transition = "transform 0.2s ease";
  if (zoomScale > 1) {
    resetZoom();
  } else {
    zoomScale = ZOOM_LEVEL;
    applyImgTransform();
  }
});

// ---------- Login da equipe ----------
const loginModal = $("loginModal");
const loginForm = $("loginForm");
const loginError = $("loginError");
const staffToggle = $("staffToggle");

const userName = () => currentUser.email.split("@")[0];

async function refreshSession() {
  const { data } = await client.auth.getSession();
  currentUser = data.session?.user || null;
  updateStaffUI();
}

function updateStaffUI() {
  $("staffLabel").textContent = currentUser ? `Sair (${userName()})` : "Área da equipe";
  staffToggle.setAttribute("aria-label", $("staffLabel").textContent);
  staffToggle.classList.toggle("logged-in", !!currentUser);
  $("staffBar").classList.toggle("hidden", !currentUser);
  renderAll();
}

staffToggle.addEventListener("click", async () => {
  if (currentUser) {
    await client.auth.signOut();
    currentUser = null;
    updateStaffUI();
    await loadWines();
    showToast("Sessão encerrada.");
  } else {
    loginError.classList.add("hidden");
    loginModal.showModal();
  }
});

const togglePasswordBtn = document.getElementById("togglePassword");
const loginPasswordInput = document.getElementById("loginPassword");
togglePasswordBtn.addEventListener("click", () => {
  const isHidden = loginPasswordInput.type === "password";
  loginPasswordInput.type = isHidden ? "text" : "password";
  togglePasswordBtn.textContent = isHidden ? "Esconder" : "Mostrar";
  togglePasswordBtn.setAttribute("aria-label", isHidden ? "Esconder senha" : "Mostrar senha");
});

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const submitBtn = loginForm.querySelector("[type=submit]");
  submitBtn.disabled = true;
  loginError.classList.add("hidden");
  const { data, error } = await client.auth.signInWithPassword({
    email: $("loginEmail").value.trim(),
    password: loginPasswordInput.value,
  });
  submitBtn.disabled = false;

  if (error) {
    loginError.textContent = error.status === 400
      ? "E-mail ou senha incorretos."
      : "Não foi possível entrar agora. Tente de novo em instantes.";
    loginError.classList.remove("hidden");
    return;
  }
  currentUser = data.user;
  loginModal.close();
  loginForm.reset();
  updateStaffUI();
  await loadWines();
  showToast(`Olá, ${userName()}!`);
});

// ---------- Vendas ----------
const saleModal = $("saleModal");
const saleForm = $("saleForm");
const saleQty = $("saleQty");
const saleError = $("saleError");
let saleTargetWine = null;

function openSaleModal(wine) {
  saleTargetWine = wine;
  $("saleWineName").textContent = wineLabel(wine);
  $("saleStockHint").textContent = `Estoque atual: ${wine.stock} ${wine.stock === 1 ? "unidade" : "unidades"}`;
  saleQty.max = wine.stock;
  saleQty.value = 1;
  saleError.classList.add("hidden");
  saleModal.showModal();
}

function showSaleError(msg) {
  saleError.textContent = msg;
  saleError.classList.remove("hidden");
}

saleForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!saleTargetWine || !currentUser) return;

  const qty = parseInt(saleQty.value, 10);
  if (!(qty >= 1 && qty <= saleTargetWine.stock)) {
    showSaleError("Quantidade inválida.");
    return;
  }

  const submitBtn = saleForm.querySelector("[type=submit]");
  submitBtn.disabled = true;
  const newStock = saleTargetWine.stock - qty;

  const { error: updateError } = await client
    .from("wines")
    .update({ stock: newStock })
    .eq("id", saleTargetWine.id);

  if (updateError) {
    submitBtn.disabled = false;
    showSaleError("Erro ao atualizar estoque. Tente de novo.");
    console.error(updateError);
    return;
  }

  const { error: logError } = await client.from("sales").insert({
    wine_id: saleTargetWine.id,
    wine_name: saleTargetWine.name,
    sold_by: currentUser.email,
  });
  if (logError) console.error(logError);

  submitBtn.disabled = false;
  saleTargetWine.stock = newStock;
  saleModal.close();
  renderAll();
  showToast(logError
    ? "Estoque atualizado, mas a venda não entrou no histórico."
    : `Venda registrada: ${qty}x ${saleTargetWine.name}`);
});

// ---------- Edit wine (com múltiplas fotos) ----------

const editModal = document.getElementById("editModal");
const editForm = document.getElementById("editForm");
const editError = document.getElementById("editError");
const editImageFile = document.getElementById("editImageFile");
const editImageStatus = document.getElementById("editImageStatus");
const editPhotosGrid = document.getElementById("editPhotosGrid");
let editTargetWine = null;

// Cada item: { type: 'existing', url } ou { type: 'new', file, previewUrl, contentType, ext }
let editPhotos = [];

function isHeic(file) {
  const name = file.name.toLowerCase();
  return name.endsWith(".heic") || name.endsWith(".heif") ||
    file.type === "image/heic" || file.type === "image/heif";
}

// Fotos de câmera têm vários MB e gastam a cota de tráfego do Supabase a cada visita ao catálogo
const MAX_PHOTO_SIDE = 1600;

async function shrinkPhoto(photo) {
  try {
    const bitmap = await createImageBitmap(photo.file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // JPEG não tem transparência
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (blob && blob.size < photo.file.size) return { file: blob, contentType: "image/jpeg", ext: "jpg" };
  } catch (err) {
    console.error(err);
  }
  return photo; // não deu para reduzir: envia a original
}

function renderEditPhotos() {
  editPhotosGrid.innerHTML = editPhotos.map((p, i) => `
    <div class="edit-photo">
      <img src="${esc(p.type === "existing" ? p.url : p.previewUrl)}" alt="Foto ${i + 1}">
      <button type="button" class="remove-photo" data-index="${i}" aria-label="Remover foto">&times;</button>
    </div>
  `).join("");

  editPhotosGrid.querySelectorAll(".remove-photo").forEach(btn => {
    btn.addEventListener("click", () => {
      editPhotos.splice(parseInt(btn.dataset.index, 10), 1);
      renderEditPhotos();
    });
  });
}

function openEditModal(wine) {
  editTargetWine = wine || null;
  editPhotos = wine ? getImages(wine).map(url => ({ type: "existing", url })) : [];

  document.getElementById("editModalTitle").textContent = wine ? "Editar vinho" : "Adicionar vinho";
  document.getElementById("categoryList").innerHTML = categories().map(c => `<option value="${esc(c)}">`).join("");

  document.getElementById("editName").value = wine ? wine.name : "";
  document.getElementById("editVintage").value = wine ? (wine.vintage || "") : "";
  document.getElementById("editCategory").value = wine ? wine.category : "";
  document.getElementById("editDescription").value = wine ? (wine.description || "") : "";
  document.getElementById("editPrice").value = wine ? wine.price : "";
  document.getElementById("editStock").value = wine ? wine.stock : 1;
  editImageFile.value = "";
  editImageStatus.textContent = "";
  editError.classList.add("hidden");
  renderEditPhotos();
  editModal.showModal();
}

addWineBtn.addEventListener("click", () => openEditModal(null));

editImageFile.addEventListener("change", async () => {
  const files = Array.from(editImageFile.files);
  if (files.length === 0) return;

  const hasHeic = files.some(isHeic);
  if (hasHeic) editImageStatus.textContent = "Convertendo fotos (formato iPhone)...";

  for (const file of files) {
    if (isHeic(file)) {
      try {
        const converted = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.85 });
        const jpegBlob = Array.isArray(converted) ? converted[0] : converted;
        editPhotos.push({
          type: "new",
          file: jpegBlob,
          previewUrl: URL.createObjectURL(jpegBlob),
          contentType: "image/jpeg",
          ext: "jpg",
        });
      } catch (err) {
        console.error(err);
        editImageStatus.textContent = "Não foi possível converter uma das fotos. Tente exportar como JPEG.";
      }
    } else {
      editPhotos.push({
        type: "new",
        file,
        previewUrl: URL.createObjectURL(file),
        contentType: file.type,
        ext: file.name.split(".").pop(),
      });
    }
  }

  if (!hasHeic || editImageStatus.textContent.startsWith("Convertendo")) {
    editImageStatus.textContent = "";
  }
  editImageFile.value = "";
  renderEditPhotos();
});

editForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;

  const submitBtn = editForm.querySelector("[type=submit]");
  submitBtn.disabled = true;
  submitBtn.textContent = "Salvando...";

  const isNew = !editTargetWine;

  try {
    const baseFields = {
      name: document.getElementById("editName").value.trim(),
      vintage: document.getElementById("editVintage").value.trim() || null,
      category: document.getElementById("editCategory").value.trim(),
      description: document.getElementById("editDescription").value.trim(),
      price: parseFloat(document.getElementById("editPrice").value),
      stock: parseInt(document.getElementById("editStock").value, 10),
    };

    // Vinho novo: cria a linha primeiro pra ter um ID (necessário pro caminho das fotos)
    if (isNew) {
      const nextSortOrder = wines.reduce((max, w) => Math.max(max, w.sort_order || 0), 0) + 1;
      const { data, error: insertError } = await client
        .from("wines")
        .insert({ ...baseFields, image_urls: [], sort_order: nextSortOrder })
        .select()
        .single();

      if (insertError) throw insertError;
      editTargetWine = data;
      wines.push(data);
    }

    const imageUrls = [];
    for (const photo of editPhotos) {
      if (photo.type === "existing") {
        imageUrls.push(photo.url);
        continue;
      }
      const upload = await shrinkPhoto(photo);
      const path = `${editTargetWine.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${upload.ext}`;
      const { error: uploadError } = await client
        .storage
        .from("wine-photos")
        .upload(path, upload.file, { upsert: true, contentType: upload.contentType, cacheControl: "31536000" });

      if (uploadError) throw uploadError;

      const { data: publicData } = client.storage.from("wine-photos").getPublicUrl(path);
      imageUrls.push(publicData.publicUrl);
    }

    const updates = {
      ...baseFields,
      image_urls: imageUrls,
      image_url: imageUrls[0] || null,
    };

    const { error: updateError } = await client
      .from("wines")
      .update(updates)
      .eq("id", editTargetWine.id);

    if (updateError) throw updateError;

    Object.assign(editTargetWine, updates);
    editModal.close();
    renderAll();
    showToast(isNew ? "Vinho adicionado ao catálogo!" : "Vinho atualizado com sucesso!");
  } catch (err) {
    console.error(err);
    editError.textContent = "Erro ao salvar. Confira os campos e tente de novo.";
    editError.classList.remove("hidden");
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Salvar alterações";
  }
});

// ---------- Tempo real (mantém estoque e fotos iguais para a equipe) ----------
client
  .channel("wines-changes")
  .on("postgres_changes", { event: "UPDATE", schema: "public", table: "wines" }, (payload) => {
    const wine = wines.find(w => w.id === payload.new.id);
    if (wine) {
      Object.assign(wine, payload.new);
      renderAll();
    }
  })
  .subscribe();

// ---------- Início ----------
renderGrid();
refreshSession().then(loadWines);
