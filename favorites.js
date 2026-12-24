const FAVORITES_STORAGE_KEY = "bitcoinExplorer.favorites";

const FAVORITE_LISTS = {
  address: "addresses",
  transaction: "transactions",
  channel: "channels",
  invoice: "invoices",
  lightningAddress: "lightningAddresses",
};

let favoriteStore = null;
let favoriteWatchStarted = false;
const favoriteAddressWatch = new Map();
const favoriteTxWatch = new Map();

const FAVORITE_NAME_KEYS = {
  addresses: "favoritesNameAddress",
  transactions: "favoritesNameTransaction",
  channels: "favoritesNameChannel",
  invoices: "favoritesNameInvoice",
  lightningAddresses: "favoritesNameLightning",
};

function emptyFavoriteStore() {
  return {
    addresses: [],
    transactions: [],
    channels: [],
    invoices: [],
    lightningAddresses: [],
    sequences: {},
  };
}

function sanitizeFavoriteList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item) => item && typeof item === "object" && typeof item.id === "string" && item.id,
  );
}

function loadFavoriteStore() {
  if (favoriteStore) return favoriteStore;

  favoriteStore = emptyFavoriteStore();
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return favoriteStore;
    const parsed = JSON.parse(raw);
    const next = emptyFavoriteStore();
    for (const listName of Object.values(FAVORITE_LISTS)) {
      next[listName] = sanitizeFavoriteList(parsed?.[listName]);
    }
    if (parsed?.sequences && typeof parsed.sequences === "object") {
      next.sequences = { ...parsed.sequences };
    }
    favoriteStore = next;
    if (ensureFavoriteSequences(favoriteStore)) {
      localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favoriteStore));
    }
  } catch (err) {
    console.error(err);
  }
  return favoriteStore;
}

function saveFavoriteStore(store) {
  favoriteStore = store;
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(store));
  } catch (err) {
    console.error(err);
  }
  if (typeof renderFavoritesManager === "function") {
    renderFavoritesManager();
  }
}

function defaultFavoriteName(listName, seq) {
  const key = FAVORITE_NAME_KEYS[listName];
  if (key && typeof t === "function") return t(key, { n: seq });
  return `Favorite #${seq}`;
}

function ensureFavoriteSequences(store) {
  let changed = false;
  if (!store.sequences || typeof store.sequences !== "object") {
    store.sequences = {};
    changed = true;
  }

  for (const listName of Object.values(FAVORITE_LISTS)) {
    if (listName === "lightningAddresses") continue;
    let next = Number(store.sequences[listName]);
    if (!Number.isInteger(next) || next < 1) next = 1;

    for (const item of store[listName]) {
      const seq = Number(item.seq);
      if (Number.isInteger(seq) && seq >= 1) {
        if (!item.name) {
          item.name = defaultFavoriteName(listName, seq);
          changed = true;
        }
        if (seq >= next) next = seq + 1;
        continue;
      }
      item.seq = next;
      if (!item.name) item.name = defaultFavoriteName(listName, next);
      next += 1;
      changed = true;
    }

    if (store.sequences[listName] !== next) {
      store.sequences[listName] = next;
      changed = true;
    }
  }

  let addressSeq = Number(store.sequences.addresses);
  if (!Number.isInteger(addressSeq) || addressSeq < 1) addressSeq = 1;
  const usedAddressSeqs = new Set(
    store.addresses
      .map((item) => Number(item.seq))
      .filter((seq) => Number.isInteger(seq) && seq >= 1),
  );
  for (const item of store.lightningAddresses) {
    const seq = Number(item.seq);
    if (item.seqGroup === "addresses" && Number.isInteger(seq) && seq >= 1) {
      usedAddressSeqs.add(seq);
      if (seq >= addressSeq) addressSeq = seq + 1;
      continue;
    }
    while (usedAddressSeqs.has(addressSeq)) addressSeq += 1;
    item.seq = addressSeq;
    item.seqGroup = "addresses";
    if (!item.name) item.name = defaultFavoriteName("addresses", addressSeq);
    usedAddressSeqs.add(addressSeq);
    addressSeq += 1;
    changed = true;
  }
  if (store.sequences.addresses !== addressSeq) {
    store.sequences.addresses = addressSeq;
    changed = true;
  }

  return changed;
}

function assignFavoriteIdentity(store, listName, entry) {
  ensureFavoriteSequences(store);
  const seq = Number(store.sequences[listName]) || 1;
  entry.seq = seq;
  entry.name = defaultFavoriteName(listName, seq);
  store.sequences[listName] = seq + 1;
}

function isStoredFavorite(listName, id) {
  if (!listName || !id) return false;
  return loadFavoriteStore()[listName].some((item) => item.id === id);
}

function isWatchableFavoriteAddress(entry) {
  if (!entry || entry.silent || entry.mode === "silent") return false;
  return entry.network === "bitcoin";
}

function isWatchableFavoriteTx(entry) {
  return Boolean(entry?.id) && entry.network === "bitcoin";
}

function currentFavoriteEntry(kind) {
  if (kind === "address") {
    const data = AppState.lastAppliedData;
    if (!data) return null;
    const watch = data.watchTarget;
    const mode = data.lookupMode || watch?.mode || "address";
    const displayValue = watch?.displayValue || data.addressData?.address;
    if (!displayValue) return null;
    const silent = Boolean(data.silentPayment || mode === "silent");
    const value = String(displayValue).trim();
    return {
      id: mode === "pubkey" ? value.toLowerCase() : value,
      mode: silent ? "silent" : mode,
      displayValue: value,
      queryKey: watch?.queryKey || value,
      network: data.network || "bitcoin",
      scriptPubKey: watch?.scriptPubKey || null,
      silent,
    };
  }

  if (kind === "transaction") {
    const data = AppState.lastAppliedTxData;
    const txid = data?.txid || AppState.currentTxLookup;
    if (!txid) return null;
    return {
      id: String(txid).trim().toLowerCase(),
      network: data?.network || "bitcoin",
    };
  }

  if (kind === "channel") {
    const data = AppState.lastAppliedLnData;
    if (data?.kind !== "channel") return null;
    const id = String(data.shortId || data.channelId || "").trim();
    if (!id) return null;
    return { id };
  }

  if (kind === "invoice") {
    const data = AppState.lastAppliedLnData;
    if (data?.kind !== "invoice" || !data.invoice) return null;
    return { id: String(data.invoice).trim().toLowerCase() };
  }

  if (kind === "lightningAddress") {
    const data = AppState.currentLnAddress;
    const address = data?.address;
    if (!address || (data.kind && data.kind !== "address")) return null;
    return { id: String(address).trim() };
  }

  return null;
}

function isCurrentFavorite(kind) {
  const entry = currentFavoriteEntry(kind);
  const listName = FAVORITE_LISTS[kind];
  if (!entry || !listName) return false;
  return isStoredFavorite(listName, entry.id);
}

function paintFavoriteButton(button, isOn) {
  if (!button) return;
  button.classList.toggle("is-favorite", Boolean(isOn));
  const markLabel = button.querySelector("[data-favorite-label='off']");
  const unmarkLabel = button.querySelector("[data-favorite-label='on']");
  if (markLabel) markLabel.hidden = Boolean(isOn);
  if (unmarkLabel) unmarkLabel.hidden = !isOn;
  button.setAttribute(
    "aria-label",
    t(isOn ? "actionMenuUnfavorite" : "actionMenuFavorite"),
  );
}

function updateFavoriteMenus() {
  paintFavoriteButton(AppDom.actionFavoriteBtn, isCurrentFavorite("address"));
  paintFavoriteButton(AppDom.txActionFavoriteBtn, isCurrentFavorite("transaction"));
  paintFavoriteButton(
    AppDom.lnChannelActionFavoriteBtn,
    isCurrentFavorite("channel"),
  );
  paintFavoriteButton(
    AppDom.lnInvoiceActionFavoriteBtn,
    isCurrentFavorite("invoice"),
  );
  paintFavoriteButton(
    AppDom.lnActionFavoriteBtn,
    isCurrentFavorite("lightningAddress"),
  );
}

function getFavoriteWatchTargets() {
  const addresses = [];
  const scriptPubKeys = [];

  for (const entry of loadFavoriteStore().addresses) {
    if (!isWatchableFavoriteAddress(entry)) continue;
    if (entry.mode === "pubkey" && entry.scriptPubKey) {
      scriptPubKeys.push(entry.scriptPubKey);
    } else if (entry.displayValue) {
      addresses.push(entry.displayValue);
    }
  }

  return { addresses, scriptPubKeys };
}

function findFavoriteAddress(predicate) {
  return loadFavoriteStore().addresses.find(predicate) || null;
}

function ensureFavoriteAddressState(id) {
  let state = favoriteAddressWatch.get(id);
  if (!state) {
    state = {
      initialized: false,
      chainTxCount: 0,
      mempoolTxCount: 0,
      lastConfirmedTxId: null,
      notifiedMempoolTxIds: new Set(),
      inFlight: false,
      pending: false,
    };
    favoriteAddressWatch.set(id, state);
  }
  return state;
}

function ensureFavoriteTxState(id) {
  let state = favoriteTxWatch.get(id);
  if (!state) {
    state = {
      initialized: false,
      confirmed: false,
      inFlight: false,
      pending: false,
    };
    favoriteTxWatch.set(id, state);
  }
  return state;
}

const NOTIFIED_MEMPOOL_TX_LIMIT = 100;

function rememberNotifiedMempoolTxs(state, txids) {
  for (const txid of txids) {
    if (txid) state.notifiedMempoolTxIds.add(txid);
  }
  const extra = state.notifiedMempoolTxIds.size - NOTIFIED_MEMPOOL_TX_LIMIT;
  if (extra <= 0) return;
  const oldest = state.notifiedMempoolTxIds.values();
  for (let index = 0; index < extra; index += 1) {
    const next = oldest.next();
    if (next.done) break;
    state.notifiedMempoolTxIds.delete(next.value);
  }
}

async function fetchFavoriteMempoolTxIds(data) {
  const key = data?.watchTarget?.queryKey;
  if (!key || data.network !== "bitcoin") return null;
  const base = data.watchTarget.mode === "pubkey" ? "scripthash" : "address";
  const txs = await fetchMempoolJson(
    `/${base}/${encodeURIComponent(key)}/txs/mempool`,
  );
  if (!Array.isArray(txs)) return [];
  return txs.map((tx) => tx?.txid).filter(Boolean);
}

async function refreshFavoriteAddress(entry) {
  if (!entry || !isStoredFavorite("addresses", entry.id)) return;
  if (!isWatchableFavoriteAddress(entry)) return;
  if (typeof loadAddressData !== "function") return;

  const state = ensureFavoriteAddressState(entry.id);
  if (state.inFlight) {
    state.pending = true;
    return;
  }

  state.inFlight = true;
  try {
    const data = await loadAddressData(entry.displayValue);
    if (!isStoredFavorite("addresses", entry.id)) return;

    const chainTxCount = Number(data.txCount);
    const mempoolTxCount = Number(data.mempoolTxCount);
    const lastConfirmedTxId = data.lastConfirmedTxId;
    if (!Number.isFinite(chainTxCount) || !Number.isFinite(mempoolTxCount)) {
      return;
    }

    // A lagging mirror can report an older chain count. Applying it makes
    // the next current count look like a new confirmation.
    if (state.initialized && chainTxCount < state.chainTxCount) return;

    let mempoolTxIds = null;
    try {
      mempoolTxIds = await fetchFavoriteMempoolTxIds(data);
    } catch (err) {
      console.error(err);
    }
    if (!isStoredFavorite("addresses", entry.id)) return;
    if (state.initialized && chainTxCount < state.chainTxCount) return;

    const chainIncreased =
      state.initialized && chainTxCount > state.chainTxCount;
    const unseenMempoolTxIds = Array.isArray(mempoolTxIds)
      ? mempoolTxIds.filter((txid) => !state.notifiedMempoolTxIds.has(txid))
      : [];
    const mempoolIncreased =
      mempoolTxIds === null &&
      state.initialized &&
      mempoolTxCount > state.mempoolTxCount;

    if (chainIncreased && typeof notifyAddressTxConfirmed === "function") {
      notifyAddressTxConfirmed({
        addressData: { address: entry.displayValue },
        lookupMode: entry.mode,
        silentPayment: false,
      });
    } else if (
      state.initialized &&
      (unseenMempoolTxIds.length > 0 || mempoolIncreased) &&
      typeof notifyAddressNewTx === "function"
    ) {
      notifyAddressNewTx({
        addressData: { address: entry.displayValue },
        lookupMode: entry.mode,
        silentPayment: false,
      });
    }

    if (Array.isArray(mempoolTxIds)) {
      rememberNotifiedMempoolTxs(state, mempoolTxIds);
    }

    state.initialized = true;
    state.chainTxCount = chainTxCount;
    if (Array.isArray(mempoolTxIds) || mempoolTxCount >= state.mempoolTxCount) {
      state.mempoolTxCount = mempoolTxCount;
    }
    state.lastConfirmedTxId = lastConfirmedTxId;
  } catch (err) {
    console.error(err);
  } finally {
    state.inFlight = false;
    if (state.pending) {
      state.pending = false;
      void refreshFavoriteAddress(entry);
    }
  }
}

async function refreshFavoriteTransaction(entry) {
  if (!entry || !isStoredFavorite("transactions", entry.id)) return;
  if (!isWatchableFavoriteTx(entry)) return;
  if (typeof loadTransactionDataForNetwork !== "function") return;

  const state = ensureFavoriteTxState(entry.id);
  if (state.initialized && state.confirmed) return;
  if (state.inFlight) {
    state.pending = true;
    return;
  }

  state.inFlight = true;
  try {
    const data = await loadTransactionDataForNetwork(
      entry.id,
      entry.network || "bitcoin",
    );
    if (!isStoredFavorite("transactions", entry.id)) return;

    const confirmed = Boolean(data.confirmed);
    if (!state.initialized) {
      state.initialized = true;
      state.confirmed = confirmed;
    } else if (confirmed && !state.confirmed) {
      state.confirmed = true;
      if (typeof notifyTxConfirmed === "function") {
        notifyTxConfirmed({ txid: entry.id });
      }
    }
  } catch (err) {
    console.error(err);
  } finally {
    state.inFlight = false;
    if (state.pending && !(state.initialized && state.confirmed)) {
      state.pending = false;
      void refreshFavoriteTransaction(entry);
    } else {
      state.pending = false;
    }
  }
}

function refreshFavoriteAddressByValue(value) {
  const needle = String(value || "").trim().toLowerCase();
  if (!needle) return;
  const entry = findFavoriteAddress((item) => {
    return [item.displayValue, item.id, item.queryKey].some(
      (candidate) => String(candidate || "").trim().toLowerCase() === needle,
    );
  });
  if (entry) void refreshFavoriteAddress(entry);
}

function refreshFavoriteByScript(script) {
  const needle = String(script || "").trim().toLowerCase();
  if (!needle) return;
  const entry = findFavoriteAddress(
    (item) => String(item.scriptPubKey || "").trim().toLowerCase() === needle,
  );
  if (entry) void refreshFavoriteAddress(entry);
}

function refreshFavoriteTransactionById(txid) {
  const id = String(txid || "").trim().toLowerCase();
  const entry = loadFavoriteStore().transactions.find((item) => item.id === id);
  if (entry) void refreshFavoriteTransaction(entry);
}

function pollFavoriteNotifications() {
  for (const entry of loadFavoriteStore().addresses) {
    if (isWatchableFavoriteAddress(entry)) void refreshFavoriteAddress(entry);
  }
  for (const entry of loadFavoriteStore().transactions) {
    if (!isWatchableFavoriteTx(entry)) continue;
    const state = favoriteTxWatch.get(entry.id);
    if (state?.initialized && state.confirmed) continue;
    void refreshFavoriteTransaction(entry);
  }
}

function startFavoriteNotificationWatch() {
  if (favoriteWatchStarted) return;
  favoriteWatchStarted = true;
  pollFavoriteNotifications();
  const intervalMs = Number(AppConstants?.UPDATE_INTERVAL_MS) || 10000;
  window.setInterval(pollFavoriteNotifications, intervalMs);
}

function toggleCurrentFavorite(kind) {
  const listName = FAVORITE_LISTS[kind];
  const entry = currentFavoriteEntry(kind);
  if (!listName || !entry) return;

  const store = loadFavoriteStore();
  const list = store[listName];
  const index = list.findIndex((item) => item.id === entry.id);
  if (index >= 0) {
    list.splice(index, 1);
    if (kind === "address") favoriteAddressWatch.delete(entry.id);
    if (kind === "transaction") favoriteTxWatch.delete(entry.id);
  } else {
    const sequenceList = kind === "lightningAddress" ? "addresses" : listName;
    assignFavoriteIdentity(store, sequenceList, entry);
    if (kind === "lightningAddress") entry.seqGroup = "addresses";
    list.push(entry);
  }
  saveFavoriteStore(store);
  updateFavoriteMenus();

  if (index < 0 && kind === "address") void refreshFavoriteAddress(entry);
  if (index < 0 && kind === "transaction") void refreshFavoriteTransaction(entry);
  if (typeof syncFavoriteSubscriptions === "function") {
    syncFavoriteSubscriptions();
  }
}

function escapeFavoriteText(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function favoriteDisplayValue(kind, item) {
  if (kind === "address") return item.displayValue || item.id;
  return item.id;
}

const FAVORITE_PANELS = ["address", "transaction", "channel", "invoice"];

let favoritesPanelKind = "address";
let favoritesEditor = null;

function favoriteTotalCount(store) {
  return FAVORITE_PANELS.reduce(
    (total, panel) => total + favoritePanelCount(store, panel),
    0,
  );
}

function ensureVisibleFavoritePanel(store) {
  if (favoritePanelCount(store, favoritesPanelKind) > 0) return;
  const next = FAVORITE_PANELS.find((panel) => favoritePanelCount(store, panel) > 0);
  if (!next) return;
  favoritesPanelKind = next;
  favoritesEditor = null;
  setFavoritesFormError("");
}

function updateFavoritesToggleVisibility(store = loadFavoriteStore()) {
  const button = document.getElementById("favoritesToggleBtn");
  const hasFavorites = favoriteTotalCount(store) > 0;
  if (button) button.hidden = !hasFavorites;
  if (!hasFavorites && isFavoritesOpen()) {
    closeFavoritesMenu({ restoreFocus: false });
  }
}

function isFavoritesOpen() {
  const overlay = document.getElementById("favoritesOverlay");
  return Boolean(overlay && !overlay.hidden);
}

function setFavoritesFormError(message) {
  const error = document.getElementById("favoritesFormError");
  if (!error) return;
  if (!message) {
    error.hidden = true;
    error.textContent = "";
    return;
  }
  error.hidden = false;
  error.textContent = message;
}

function updateFavoritesToggleState(open) {
  const button = document.getElementById("favoritesToggleBtn");
  if (!button) return;
  button.classList.toggle("is-active", open);
  button.setAttribute("aria-pressed", String(open));
  button.setAttribute("aria-expanded", String(open));
}

function favoritePanelEntries(store, panel) {
  if (panel === "address") {
    return [
      ...store.addresses.map((item) => ({ item, kind: "address" })),
      ...store.lightningAddresses.map((item) => ({
        item,
        kind: "lightningAddress",
      })),
    ].sort((a, b) => Number(a.item.seq) - Number(b.item.seq));
  }
  const listName = FAVORITE_LISTS[panel];
  return (store[listName] || []).map((item) => ({ item, kind: panel }));
}

function favoritePanelCount(store, panel) {
  if (panel === "address") {
    return store.addresses.length + store.lightningAddresses.length;
  }
  return store[FAVORITE_LISTS[panel]]?.length || 0;
}

function findFavoriteEntry(store, kind, id) {
  const listName = FAVORITE_LISTS[kind];
  const list = store[listName] || [];
  const index = list.findIndex((entry) => entry.id === id);
  return { list, index, item: index >= 0 ? list[index] : null };
}

function renderFavoritesManager() {
  const listEl = document.getElementById("favoritesList");
  const store = loadFavoriteStore();
  ensureVisibleFavoritePanel(store);
  updateFavoritesToggleVisibility(store);
  if (!listEl) return;

  document.querySelectorAll("[data-favorites-panel]").forEach((button) => {
    const panel = button.getAttribute("data-favorites-panel");
    const count = favoritePanelCount(store, panel);
    const countNode = button.querySelector("[data-favorites-count]");
    if (countNode) countNode.textContent = String(count);
    const visible = count > 0;
    button.hidden = !visible;
    const active = visible && panel === favoritesPanelKind;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
  });

  const entries = favoritePanelEntries(store, favoritesPanelKind);
  if (entries.length === 0) {
    listEl.innerHTML = `<li class="favorites-empty">${escapeFavoriteText(t("favoritesEmpty"))}</li>`;
    return;
  }

  listEl.innerHTML = entries
    .map(({ item, kind }) => {
      const value = favoriteDisplayValue(kind, item);
      const shortValue =
        typeof truncateMiddle === "function" ? truncateMiddle(value, 28) : value;
      const editing =
        favoritesEditor &&
        favoritesEditor.id === item.id &&
        favoritesEditor.kind === kind;
      const nameHtml = editing
        ? `<form class="favorites-item__editor" data-editor="rename">
              <input type="text" value="${escapeFavoriteText(item.name || "")}" data-favorites-editor-input aria-label="${escapeFavoriteText(t("favoritesRename"))}" />
              <button class="favorites-item__action" type="submit">${escapeFavoriteText(t("favoritesSave"))}</button>
              <button class="favorites-item__action" type="button" data-favorites-cancel>${escapeFavoriteText(t("favoritesCancel"))}</button>
            </form>`
        : `<div class="favorites-item__name">${escapeFavoriteText(item.name || "")}</div>`;
      return `<li class="favorites-item" data-favorite-id="${escapeFavoriteText(item.id)}" data-favorite-kind="${escapeFavoriteText(kind)}">
        <div class="favorites-item__main">
          <div class="favorites-item__title">${nameHtml}</div>
          <button class="favorites-item__value" type="button" data-favorites-open title="${escapeFavoriteText(value)}">${escapeFavoriteText(shortValue)}</button>
        </div>
        <div class="favorites-item__actions">
          <button class="favorites-item__action" type="button" data-favorites-rename>${escapeFavoriteText(t("favoritesRename"))}</button>
          <button class="favorites-item__action favorites-item__action--danger" type="button" data-favorites-delete>${escapeFavoriteText(t("favoritesDelete"))}</button>
        </div>
      </li>`;
    })
    .join("");

  if (favoritesEditor) {
    const editorInput = listEl.querySelector("[data-favorites-editor-input]");
    editorInput?.focus();
    editorInput?.select();
  }
}

function renameFavorite(kind, id, name) {
  const trimmed = String(name || "").trim();
  if (!trimmed) {
    setFavoritesFormError(t("favoritesErrorEmpty"));
    return;
  }
  const store = loadFavoriteStore();
  const found = findFavoriteEntry(store, kind, id);
  if (!found.item) return;
  found.item.name = trimmed;
  favoritesEditor = null;
  setFavoritesFormError("");
  saveFavoriteStore(store);
}

function deleteFavorite(kind, id) {
  const store = loadFavoriteStore();
  const found = findFavoriteEntry(store, kind, id);
  if (!found.item) return;
  found.list.splice(found.index, 1);
  if (kind === "address") favoriteAddressWatch.delete(id);
  if (kind === "transaction") favoriteTxWatch.delete(id);
  if (favoritesEditor?.id === id && favoritesEditor?.kind === kind) {
    favoritesEditor = null;
  }
  setFavoritesFormError("");
  saveFavoriteStore(store);
  updateFavoriteMenus();
  if (typeof syncFavoriteSubscriptions === "function") {
    syncFavoriteSubscriptions();
  }
}

function closeFavoritesMenu(options = {}) {
  const overlay = document.getElementById("favoritesOverlay");
  if (!overlay || overlay.hidden) return;
  overlay.hidden = true;
  document.body.classList.remove("settings-open");
  updateFavoritesToggleState(false);
  favoritesEditor = null;
  setFavoritesFormError("");
  if (options.restoreFocus !== false) {
    document.getElementById("favoritesToggleBtn")?.focus();
  }
}

function openFavoritesMenu() {
  const overlay = document.getElementById("favoritesOverlay");
  if (!overlay) return;
  const store = loadFavoriteStore();
  if (favoriteTotalCount(store) === 0) {
    updateFavoritesToggleVisibility(store);
    return;
  }
  if (typeof hideNotifyHistory === "function") hideNotifyHistory();
  if (typeof closeSettingsMenu === "function") {
    closeSettingsMenu({ restoreFocus: false });
  }
  if (typeof applySettingsPopupSize === "function") {
    applySettingsPopupSize(document.getElementById("favoritesView"));
  }
  overlay.hidden = false;
  document.body.classList.add("settings-open");
  updateFavoritesToggleState(true);
  renderFavoritesManager();
  document.getElementById("favoritesView")?.focus();
}

function initFavoritesManager() {
  const overlay = document.getElementById("favoritesOverlay");
  const view = document.getElementById("favoritesView");
  const button = document.getElementById("favoritesToggleBtn");
  const list = document.getElementById("favoritesList");
  if (!overlay || !button) return;

  button.addEventListener("click", () => {
    if (isFavoritesOpen()) {
      closeFavoritesMenu();
      return;
    }
    openFavoritesMenu();
  });

  document.getElementById("favoritesCloseBtn")?.addEventListener("click", (event) => {
    event.stopPropagation();
    closeFavoritesMenu();
  });

  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) closeFavoritesMenu();
  });

  view?.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  overlay.querySelectorAll("[data-favorites-panel]").forEach((tab) => {
    tab.addEventListener("click", () => {
      favoritesPanelKind = tab.getAttribute("data-favorites-panel") || "address";
      favoritesEditor = null;
      setFavoritesFormError("");
      renderFavoritesManager();
    });
  });

  list?.addEventListener("click", (event) => {
    const row = event.target.closest?.("[data-favorite-id]");
    if (!row) return;
    const id = row.getAttribute("data-favorite-id");
    const kind = row.getAttribute("data-favorite-kind");
    if (event.target.closest("[data-favorites-cancel]")) {
      favoritesEditor = null;
      setFavoritesFormError("");
      renderFavoritesManager();
      return;
    }
    if (event.target.closest("[data-favorites-rename]")) {
      if (favoritesEditor?.id === id && favoritesEditor?.kind === kind) return;
      favoritesEditor = { id, kind, action: "rename" };
      setFavoritesFormError("");
      renderFavoritesManager();
      return;
    }
    if (event.target.closest("[data-favorites-delete]")) {
      deleteFavorite(kind, id);
      return;
    }
    const openButton = event.target.closest("[data-favorites-open]");
    if (openButton && typeof navigateToSearch === "function") {
      const store = loadFavoriteStore();
      const found = findFavoriteEntry(store, kind, id);
      if (!found.item) return;
      closeFavoritesMenu({ restoreFocus: false });
      navigateToSearch(favoriteDisplayValue(kind, found.item));
    }
  });

  list?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!event.target.closest?.("[data-favorites-editor-input]")) return;
    event.preventDefault();
    event.stopPropagation();
    favoritesEditor = null;
    setFavoritesFormError("");
    renderFavoritesManager();
  });

  list?.addEventListener("submit", (event) => {
    const formEl = event.target.closest?.("[data-editor]");
    const row = event.target.closest?.("[data-favorite-id]");
    if (!formEl || !row) return;
    event.preventDefault();
    const id = row.getAttribute("data-favorite-id");
    const kind = row.getAttribute("data-favorite-kind");
    const value = formEl.querySelector("[data-favorites-editor-input]")?.value;
    renameFavorite(kind, id, value);
  });

  if (typeof onLanguageChange === "function") {
    onLanguageChange(() => {
      if (isFavoritesOpen()) renderFavoritesManager();
    });
  }
}

window.getFavoriteWatchTargets = getFavoriteWatchTargets;
window.updateFavoriteMenus = updateFavoriteMenus;
window.toggleCurrentFavorite = toggleCurrentFavorite;
window.startFavoriteNotificationWatch = startFavoriteNotificationWatch;
window.refreshFavoriteAddressByValue = refreshFavoriteAddressByValue;
window.refreshFavoriteByScript = refreshFavoriteByScript;
window.refreshFavoriteTransactionById = refreshFavoriteTransactionById;
window.openFavoritesMenu = openFavoritesMenu;
window.closeFavoritesMenu = closeFavoritesMenu;
window.isFavoritesOpen = isFavoritesOpen;
window.renderFavoritesManager = renderFavoritesManager;

updateFavoriteMenus();
updateFavoritesToggleVisibility();
initFavoritesManager();
