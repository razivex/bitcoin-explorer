function actionMenuPairs() {
  return [
    [AppDom.actionMenu, AppDom.actionMenuBtn],
    [AppDom.lnActionMenu, AppDom.lnActionMenuBtn],
    [AppDom.txActionMenu, AppDom.txActionMenuBtn],
    [AppDom.lnChannelActionMenu, AppDom.lnChannelActionMenuBtn],
    [AppDom.lnInvoiceActionMenu, AppDom.lnInvoiceActionMenuBtn],
  ];
}

function hideActionMenu() {
  for (const [menu, button] of actionMenuPairs()) {
    if (menu) menu.hidden = true;
    button?.setAttribute("aria-expanded", "false");
  }
}

function isAnyActionMenuOpen() {
  return actionMenuPairs().some(([menu]) => menu && !menu.hidden);
}

function toggleNamedActionMenu(menu, button, canOpen) {
  if (!menu || !button || !canOpen) return;

  const willOpen = menu.hidden;
  hideActionMenu();
  if (willOpen) {
    if (typeof updateFavoriteMenus === "function") updateFavoriteMenus();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
  }
}

function toggleActionMenu() {
  toggleNamedActionMenu(
    AppDom.actionMenu,
    AppDom.actionMenuBtn,
    Boolean(AppState.currentLookupInput && AppDom.resultEl?.classList.contains("show")),
  );
}

function toggleLnActionMenu() {
  toggleNamedActionMenu(
    AppDom.lnActionMenu,
    AppDom.lnActionMenuBtn,
    Boolean(AppState.currentLnAddress),
  );
}

function toggleTxActionMenu() {
  toggleNamedActionMenu(
    AppDom.txActionMenu,
    AppDom.txActionMenuBtn,
    Boolean(AppState.currentTxLookup && AppDom.txResultEl?.classList.contains("show")),
  );
}

function toggleLnChannelActionMenu() {
  toggleNamedActionMenu(
    AppDom.lnChannelActionMenu,
    AppDom.lnChannelActionMenuBtn,
    AppState.lastAppliedLnData?.kind === "channel" &&
      AppDom.lnChannelResultEl?.classList.contains("show"),
  );
}

function toggleLnInvoiceActionMenu() {
  toggleNamedActionMenu(
    AppDom.lnInvoiceActionMenu,
    AppDom.lnInvoiceActionMenuBtn,
    AppState.lastAppliedLnData?.kind === "invoice" &&
      AppDom.lnInvoiceResultEl?.classList.contains("show"),
  );
}

function bindFavoriteAction(button, kind) {
  button?.addEventListener("click", () => {
    hideActionMenu();
    if (typeof toggleCurrentFavorite === "function") {
      toggleCurrentFavorite(kind);
    }
  });
}

function bindActionMenuEvents() {
  AppDom.actionMenuBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleActionMenu();
  });

  AppDom.lnActionMenuBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleLnActionMenu();
  });

  AppDom.txActionMenuBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleTxActionMenu();
  });

  AppDom.lnChannelActionMenuBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleLnChannelActionMenu();
  });

  AppDom.lnInvoiceActionMenuBtn?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleLnInvoiceActionMenu();
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".action-menu") && isAnyActionMenuOpen()) {
      hideActionMenu();
    }
  });

  bindFavoriteAction(AppDom.actionFavoriteBtn, "address");
  bindFavoriteAction(AppDom.txActionFavoriteBtn, "transaction");
  bindFavoriteAction(AppDom.lnChannelActionFavoriteBtn, "channel");
  bindFavoriteAction(AppDom.lnInvoiceActionFavoriteBtn, "invoice");
  bindFavoriteAction(AppDom.lnActionFavoriteBtn, "lightningAddress");

  AppDom.actionQrBtn?.addEventListener("click", () => {
    hideActionMenu();
    void showQrCode();
  });

  AppDom.actionExportBtn?.addEventListener("click", () => {
    hideActionMenu();
    void exportAddressTransactions();
  });

  AppDom.lnActionQrBtn?.addEventListener("click", () => {
    hideActionMenu();
    const address = AppState.currentLnAddress?.address || AppState.currentLookupInput;
    void showQrCode(address);
  });

  AppDom.lnActionInvoiceBtn?.addEventListener("click", () => {
    hideActionMenu();
    openInvoiceOverlay();
  });
}

window.hideActionMenu = hideActionMenu;
window.toggleActionMenu = toggleActionMenu;
window.toggleLnActionMenu = toggleLnActionMenu;
window.bindActionMenuEvents = bindActionMenuEvents;
