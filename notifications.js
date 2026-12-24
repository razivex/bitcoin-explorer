const NOTIFY_STORAGE_KEY = "bitcoin-explorer-notifications";
const NOTIFY_TYPES = [
  "newBlock",
  "difficultyAdjustment",
  "halving",
  "txConfirmed",
  "addressNewTx",
];

const NOTIFY_MODES = ["off", "on", "silent"];
const LEGACY_SOUNDS_KEY = "bitcoin-explorer-sounds-enabled";

const DEFAULT_NOTIFY_PREFS = {
  newBlock: "off",
  difficultyAdjustment: "off",
  halving: "off",
  txConfirmed: "off",
  addressNewTx: "off",
};

let notifyPrefs = { ...DEFAULT_NOTIFY_PREFS };
let notifyServiceWorkerPromise = null;

function isNotificationApiAvailable() {
  return typeof window.Notification === "function";
}

function ensureNotifyServiceWorker() {
  if (notifyServiceWorkerPromise) return notifyServiceWorkerPromise;
  if (!("serviceWorker" in navigator)) {
    notifyServiceWorkerPromise = Promise.resolve(null);
    return notifyServiceWorkerPromise;
  }

  notifyServiceWorkerPromise = navigator.serviceWorker
    .register("sw.js")
    .then((registration) => registration)
    .catch((err) => {
      console.error(err);
      return null;
    });
  return notifyServiceWorkerPromise;
}

function isNotifyMode(value) {
  return NOTIFY_MODES.includes(value);
}

function legacySoundsEnabled() {
  try {
    const stored = localStorage.getItem(LEGACY_SOUNDS_KEY);
    if (stored === null) return true;
    return stored === "true";
  } catch (err) {
    console.error(err);
    return true;
  }
}

function notifyModeFromStored(value, audible) {
  if (isNotifyMode(value)) return value;
  if (value === true) return audible ? "on" : "silent";
  return "off";
}

function loadNotificationPrefs() {
  try {
    const stored = localStorage.getItem(NOTIFY_STORAGE_KEY);
    if (!stored) return { ...DEFAULT_NOTIFY_PREFS };
    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object") {
      return { ...DEFAULT_NOTIFY_PREFS };
    }
    const audible = legacySoundsEnabled();
    let migrated = false;
    const next = { ...DEFAULT_NOTIFY_PREFS };
    for (const type of NOTIFY_TYPES) {
      if (!isNotifyMode(parsed[type])) migrated = true;
      next[type] = notifyModeFromStored(parsed[type], audible);
    }
    // Older builds stored address confirmations separately.
    if (parsed.addressTxConfirmed && !isNotifyMode(parsed.txConfirmed)) {
      next.txConfirmed = audible ? "on" : "silent";
      migrated = true;
    }
    if (migrated) saveNotificationPrefs(next);
    return next;
  } catch (err) {
    console.error(err);
    return { ...DEFAULT_NOTIFY_PREFS };
  }
}

function saveNotificationPrefs(prefs) {
  try {
    localStorage.setItem(NOTIFY_STORAGE_KEY, JSON.stringify(prefs));
  } catch (err) {
    console.error(err);
  }
}

function getNotificationPrefs() {
  return { ...notifyPrefs };
}

function getNotificationMode(type) {
  const mode = notifyPrefs[type];
  return isNotifyMode(mode) ? mode : "off";
}

function isNotificationEnabled(type) {
  return getNotificationMode(type) !== "off";
}

function isNotificationAudible(type) {
  return getNotificationMode(type) === "on";
}

function anyNotificationEnabled() {
  return NOTIFY_TYPES.some((type) => isNotificationEnabled(type));
}

async function ensureNotificationPermission() {
  if (!isNotificationApiAvailable()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;

  try {
    const result = await Notification.requestPermission();
    return result === "granted";
  } catch (err) {
    console.error(err);
    return false;
  }
}

async function setNotificationMode(type, mode) {
  if (!NOTIFY_TYPES.includes(type) || !isNotifyMode(mode)) {
    return getNotificationMode(type);
  }

  const previous = getNotificationMode(type);

  if (mode === "on" || mode === "silent") {
    const granted = await ensureNotificationPermission();
    if (!granted) {
      notifyPrefs = { ...notifyPrefs, [type]: "off" };
      saveNotificationPrefs(notifyPrefs);
      syncNotifyHistoryAvailability();
      return "off";
    }
  }

  notifyPrefs = { ...notifyPrefs, [type]: mode };
  saveNotificationPrefs(notifyPrefs);
  syncNotifyHistoryAvailability();

  if (previous === "off" && getNotificationMode(type) !== "off") {
    showAppNotification({
      title: t("notifyTestTitle"),
      body: t("notifyTestBody"),
      tag: "notify-test",
      sound: mode === "on",
    });
  }

  return notifyPrefs[type];
}

function shortNotifyId(value, visibleChars = 22) {
  const text = String(value || "");
  if (!text) return "";
  if (typeof truncateMiddle === "function") {
    return truncateMiddle(text, visibleChars);
  }
  if (text.length <= visibleChars) return text;
  return `${text.slice(0, 8)}...${text.slice(-8)}`;
}

function notificationOptions({ body, tag }) {
  return {
    body: body || "",
    tag: tag || undefined,
    // The app bell is the only sound. The system notification stays quiet.
    silent: true,
    renotify: Boolean(tag),
    icon: "favicon.svg",
  };
}

function showNotificationViaConstructor(title, options) {
  const notification = new Notification(title, options);
  notification.addEventListener("click", () => {
    try {
      window.focus();
    } catch (err) {
      console.error(err);
    }
    notification.close();
  });
}

const NOTIFY_LOG_KEY = "bitcoinExplorer.notificationLog";
const NOTIFY_LOG_LIMIT = 5;

function loadNotifyLog() {
  try {
    const raw = localStorage.getItem(NOTIFY_LOG_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.title === "string")
      .slice(0, NOTIFY_LOG_LIMIT);
  } catch (err) {
    console.error(err);
    return [];
  }
}

function saveNotifyLog(entries) {
  try {
    localStorage.setItem(NOTIFY_LOG_KEY, JSON.stringify(entries));
  } catch (err) {
    console.error(err);
  }
}

function unreadNotifyCount(entries) {
  return entries.filter((item) => item.unread !== false).length;
}

function markNotifyLogRead() {
  const entries = loadNotifyLog();
  if (!entries.some((item) => item.unread !== false)) return;
  saveNotifyLog(entries.map((item) => ({ ...item, unread: false })));
}

function recordShownNotification({ title, body }) {
  const entry = {
    title: String(title || ""),
    body: String(body || ""),
    at: Date.now(),
    unread: !isNotifyHistoryOpen(),
  };
  if (!entry.title) return;
  saveNotifyLog([entry, ...loadNotifyLog()].slice(0, NOTIFY_LOG_LIMIT));
  renderNotifyHistory();
}

function updateNotifyBadge(count) {
  const shown = Math.min(Math.max(Number(count) || 0, 0), NOTIFY_LOG_LIMIT);
  const badge = document.getElementById("notifyHistoryBadge");
  if (badge) {
    badge.hidden = shown === 0;
    badge.textContent = String(shown);
  }

  const button = document.getElementById("notifyHistoryBtn");
  if (!button) return;
  const label = t("notifyHistoryLabel");
  const text = shown > 0 ? `${label} (${shown})` : label;
  button.setAttribute("aria-label", text);
  button.title = text;
}

function syncNotifyHistoryAvailability() {
  const enabled = anyNotificationEnabled();
  if (!enabled) {
    if (loadNotifyLog().length) saveNotifyLog([]);
    hideNotifyHistory();
  }
  const root = document.querySelector(".notify-history");
  if (root) root.hidden = !enabled;
  if (enabled) renderNotifyHistory();
  else updateNotifyBadge(0);
}

function renderNotifyHistory() {
  const entries = loadNotifyLog();
  updateNotifyBadge(unreadNotifyCount(entries));

  const list = document.getElementById("notifyHistoryList");
  if (!list) return;

  list.replaceChildren();
  if (entries.length === 0) {
    const empty = document.createElement("li");
    empty.className = "notify-history__empty";
    empty.textContent = t("notifyHistoryEmpty");
    list.appendChild(empty);
    return;
  }

  for (const entry of entries) {
    const item = document.createElement("li");
    item.className = "notify-history__item";
    const title = document.createElement("span");
    title.className = "notify-history__title";
    title.textContent = entry.title;
    item.appendChild(title);
    if (entry.body) {
      const body = document.createElement("span");
      body.className = "notify-history__body";
      body.textContent = entry.body;
      item.appendChild(body);
    }
    list.appendChild(item);
  }
}

function isNotifyHistoryOpen() {
  const list = document.getElementById("notifyHistoryList");
  return Boolean(list && !list.hidden);
}

function hideNotifyHistory() {
  const list = document.getElementById("notifyHistoryList");
  const button = document.getElementById("notifyHistoryBtn");
  if (list) list.hidden = true;
  button?.classList.remove("is-open");
  button?.setAttribute("aria-expanded", "false");
}

function toggleNotifyHistory() {
  const list = document.getElementById("notifyHistoryList");
  const button = document.getElementById("notifyHistoryBtn");
  if (!list || !button) return;

  const willOpen = list.hidden;
  hideNotifyHistory();
  if (!willOpen) return;

  markNotifyLogRead();
  renderNotifyHistory();
  list.hidden = false;
  button.classList.add("is-open");
  button.setAttribute("aria-expanded", "true");
}

function initNotifyHistory() {
  renderNotifyHistory();

  const button = document.getElementById("notifyHistoryBtn");
  button?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleNotifyHistory();
  });

  document.addEventListener("click", (event) => {
    if (!isNotifyHistoryOpen()) return;
    if (event.target.closest(".notify-history")) return;
    hideNotifyHistory();
  });

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || !isNotifyHistoryOpen()) return;
      event.stopPropagation();
      hideNotifyHistory();
    },
    true,
  );
}

function showAppNotification({ title, body, tag, sound = false }) {
  if (!isNotificationApiAvailable()) return;
  if (Notification.permission !== "granted") return;

  recordShownNotification({ title, body });
  if (sound && typeof playBellSound === "function") {
    playBellSound();
  }

  const options = notificationOptions({ body, tag });

  void ensureNotifyServiceWorker()
    .then((registration) => {
      if (registration?.showNotification) {
        return registration.showNotification(title, options);
      }
      showNotificationViaConstructor(title, options);
      return undefined;
    })
    .catch((err) => {
      console.error(err);
      try {
        showNotificationViaConstructor(title, options);
      } catch (fallbackErr) {
        console.error(fallbackErr);
      }
    });
}

function formatNotifyHeight(height) {
  if (typeof formatBlockHeight === "function") {
    return formatBlockHeight(height);
  }
  return String(height);
}

function heightCrossedInterval(previousHeight, nextHeight, interval) {
  const prev = Number(previousHeight);
  const next = Number(nextHeight);
  const step = Number(interval);
  if (
    !Number.isFinite(prev) ||
    !Number.isFinite(next) ||
    !Number.isFinite(step) ||
    step <= 0 ||
    next <= prev
  ) {
    return false;
  }
  return Math.floor(next / step) > Math.floor(prev / step);
}

function latestIntervalHeight(height, interval) {
  const next = Number(height);
  const step = Number(interval);
  if (!Number.isFinite(next) || !Number.isFinite(step) || step <= 0) {
    return null;
  }
  return Math.floor(next / step) * step;
}

function subsidyBtcAtHeight(height) {
  const interval = Number(AppConstants?.HALVING_INTERVAL);
  const era = Math.floor(Number(height) / interval);
  if (!Number.isFinite(era) || era < 0) return null;
  return 50 / 2 ** era;
}

function formatNotifySubsidy(subsidyBtc) {
  const value = Number(subsidyBtc);
  if (!Number.isFinite(value)) return "";
  const locale = typeof getLocale === "function" ? getLocale() : undefined;
  return value.toLocaleString(locale, { maximumFractionDigits: 8 });
}

let lastNotifiedBlockHeight = null;
let lastNotifiedDifficultyHeight = null;
let lastNotifiedHalvingHeight = null;

function notifyNewBlock(height) {
  if (!isNotificationEnabled("newBlock")) return;
  const blockHeight = Number(height);
  if (!Number.isFinite(blockHeight)) return;
  if (lastNotifiedBlockHeight === blockHeight) return;
  lastNotifiedBlockHeight = blockHeight;
  showAppNotification({
    title: t("notifyNewBlock"),
    body: t("notifyBodyBlock", { height: formatNotifyHeight(blockHeight) }),
    tag: `block-${blockHeight}`,
    sound: isNotificationAudible("newBlock"),
  });
}

function notifyDifficultyAdjustment(height) {
  if (!isNotificationEnabled("difficultyAdjustment")) return;
  const retargetHeight = Number(height);
  if (!Number.isFinite(retargetHeight) || retargetHeight <= 0) return;
  if (lastNotifiedDifficultyHeight === retargetHeight) return;
  lastNotifiedDifficultyHeight = retargetHeight;
  showAppNotification({
    title: t("notifyDifficulty"),
    body: t("notifyBodyDifficulty", {
      height: formatNotifyHeight(retargetHeight),
    }),
    tag: `difficulty-${retargetHeight}`,
    sound: isNotificationAudible("difficultyAdjustment"),
  });
}

function notifyHalving(height) {
  if (!isNotificationEnabled("halving")) return;
  const halvingHeight = Number(height);
  if (!Number.isFinite(halvingHeight) || halvingHeight <= 0) return;
  if (lastNotifiedHalvingHeight === halvingHeight) return;
  lastNotifiedHalvingHeight = halvingHeight;
  const subsidy = subsidyBtcAtHeight(halvingHeight);
  showAppNotification({
    title: t("notifyHalving"),
    body: t("notifyBodyHalving", {
      height: formatNotifyHeight(halvingHeight),
      subsidy: formatNotifySubsidy(subsidy),
    }),
    tag: `halving-${halvingHeight}`,
    sound: isNotificationAudible("halving"),
  });
}

function onBlockHeightAdvanced(previousHeight, nextHeight) {
  notifyNewBlock(nextHeight);

  const difficultyInterval = Number(
    AppConstants?.DIFFICULTY_ADJUSTMENT_INTERVAL,
  );
  if (heightCrossedInterval(previousHeight, nextHeight, difficultyInterval)) {
    notifyDifficultyAdjustment(
      latestIntervalHeight(nextHeight, difficultyInterval),
    );
  }

  const halvingInterval = Number(AppConstants?.HALVING_INTERVAL);
  if (heightCrossedInterval(previousHeight, nextHeight, halvingInterval)) {
    notifyHalving(latestIntervalHeight(nextHeight, halvingInterval));
  }
}

function notifyTxConfirmed(data) {
  if (!isNotificationEnabled("txConfirmed")) return;
  const txid = data?.txid || AppState.currentTxLookup;
  if (!txid) return;
  showAppNotification({
    title: t("notifyTxConfirmed"),
    body: t("notifyBodyTx", { txid: shortNotifyId(txid) }),
    tag: `tx-confirmed-${txid}`,
    sound: isNotificationAudible("txConfirmed"),
  });
}

function isSilentPaymentData(data) {
  return Boolean(data?.silentPayment || data?.lookupMode === "silent");
}

function notifyAddressNewTx(data) {
  if (!isNotificationEnabled("addressNewTx")) return;
  if (isSilentPaymentData(data)) return;
  const address = data?.addressData?.address || AppState.currentLookupInput;
  if (!address) return;
  showAppNotification({
    title: t("notifyAddressNewTx"),
    body: t("notifyBodyAddress", { address: shortNotifyId(address) }),
    tag: `addr-new-${address}`,
    sound: isNotificationAudible("addressNewTx"),
  });
}

function notifyAddressTxConfirmed(data) {
  if (!isNotificationEnabled("txConfirmed")) return;
  if (isSilentPaymentData(data)) return;
  const address = data?.addressData?.address || AppState.currentLookupInput;
  if (!address) return;
  showAppNotification({
    title: t("notifyTxConfirmed"),
    body: t("notifyBodyAddress", { address: shortNotifyId(address) }),
    tag: `addr-confirmed-${address}`,
    sound: isNotificationAudible("txConfirmed"),
  });
}

function updateNotificationsUi() {
  const settingsNotifyValue = document.getElementById("settingsNotifyValue");
  const settingsNotifyNav = document.getElementById("settingsNavNotifications");
  const supported = isNotificationApiAvailable();
  if (
    supported &&
    Notification.permission === "denied" &&
    anyNotificationEnabled()
  ) {
    notifyPrefs = { ...DEFAULT_NOTIFY_PREFS };
    saveNotificationPrefs(notifyPrefs);
  }
  const prefs = getNotificationPrefs();

  if (settingsNotifyNav) {
    settingsNotifyNav.disabled = !supported;
    settingsNotifyNav.setAttribute("aria-disabled", String(!supported));
    settingsNotifyNav.classList.toggle("is-unavailable", !supported);
  }

  if (settingsNotifyValue) {
    settingsNotifyValue.hidden = !supported;
    if (supported) {
      settingsNotifyValue.textContent = anyNotificationEnabled()
        ? t("notificationsOn")
        : t("notificationsOff");
    } else {
      settingsNotifyValue.textContent = "";
    }
  }

  if (
    !supported &&
    typeof getCurrentSettingsPanel === "function" &&
    getCurrentSettingsPanel() === "notifications" &&
    typeof setSettingsPanel === "function"
  ) {
    setSettingsPanel("language");
  }

  // Language and currency rows reuse this option class. Only real notification
  // toggles may be disabled or have their checked state rewritten.
  document.querySelectorAll("#notifyMenu [data-notify]").forEach((option) => {
    const type = option.dataset.notify;
    const mode = type ? getNotificationMode(type) : "off";
    option.classList.remove("is-selected", "is-on", "is-silent", "is-off");
    option.classList.add(`is-${mode}`);
    option.dataset.mode = mode;
    option.setAttribute(
      "aria-pressed",
      mode === "on" ? "true" : mode === "silent" ? "mixed" : "false",
    );
    option.disabled = !supported;
    const label = option.querySelector(".notifications-menu__label")?.textContent?.trim() || "";
    const modeLabel = t(
      mode === "on"
        ? "notifyToggleOn"
        : mode === "silent"
          ? "notifyToggleSilent"
          : "notifyToggleOff",
    );
    if (label) option.setAttribute("aria-label", `${label}: ${modeLabel}`);
  });

  syncNotifyHistoryAvailability();
}

notifyPrefs = loadNotificationPrefs();
updateNotificationsUi();
if (anyNotificationEnabled()) {
  void ensureNotifyServiceWorker();
}

window.NOTIFY_TYPES = NOTIFY_TYPES;
window.updateNotificationsUi = updateNotificationsUi;
window.isNotificationApiAvailable = isNotificationApiAvailable;
window.getNotificationPrefs = getNotificationPrefs;
window.isNotificationEnabled = isNotificationEnabled;
window.isNotificationAudible = isNotificationAudible;
window.anyNotificationEnabled = anyNotificationEnabled;
window.getNotificationMode = getNotificationMode;
window.setNotificationMode = setNotificationMode;
window.notifyNewBlock = notifyNewBlock;
window.notifyDifficultyAdjustment = notifyDifficultyAdjustment;
window.notifyHalving = notifyHalving;
window.onBlockHeightAdvanced = onBlockHeightAdvanced;
window.notifyTxConfirmed = notifyTxConfirmed;
window.notifyAddressNewTx = notifyAddressNewTx;
window.notifyAddressTxConfirmed = notifyAddressTxConfirmed;
window.isSilentPaymentData = isSilentPaymentData;
window.hideNotifyHistory = hideNotifyHistory;
window.renderNotifyHistory = renderNotifyHistory;

initNotifyHistory();
