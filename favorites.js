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

function emptyFavoriteStore() {
  return {
    addresses: [],
    transactions: [],
    channels: [],
    invoices: [],
    lightningAddresses: [],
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
    favoriteStore = next;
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

window.getFavoriteWatchTargets = getFavoriteWatchTargets;
window.updateFavoriteMenus = updateFavoriteMenus;
window.toggleCurrentFavorite = toggleCurrentFavorite;
window.startFavoriteNotificationWatch = startFavoriteNotificationWatch;
window.refreshFavoriteAddressByValue = refreshFavoriteAddressByValue;
window.refreshFavoriteByScript = refreshFavoriteByScript;
window.refreshFavoriteTransactionById = refreshFavoriteTransactionById;

updateFavoriteMenus();
