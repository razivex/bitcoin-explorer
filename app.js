function initApp() {
  try {
    loadCachedMarketMetrics();
    startBlockHeightRefresh();
    startMarketMetricsRefresh();
    if (typeof bindPricePollingEvents === "function") {
      bindPricePollingEvents();
    }
    // Paint cached values immediately; Loading… only when a card has no cache.
    if (typeof updateBlockHeightTooltip === "function") {
      updateBlockHeightTooltip();
    }
  } catch (err) {
    console.error(err);
  }

  if (typeof startFavoriteNotificationWatch === "function") {
    startFavoriteNotificationWatch();
  }
}

function bindAppEvents() {
  AppDom.lookupBtn.addEventListener("click", () => performLookup());
  AppDom.homeLogoLink?.addEventListener("click", (event) => {
    if (typeof goToHome === "function") {
      goToHome(event);
    }
  });
  if (typeof bindNavViewEvents === "function") {
    bindNavViewEvents();
  }
  bindActionMenuEvents();
  bindInvoiceOverlayEvents();
  bindQrEvents();
  if (typeof bindLightningChannelTxLinks === "function") {
    bindLightningChannelTxLinks();
  }
  AppDom.txBackBtn?.addEventListener("click", () => {
    if (typeof goBackFromTransaction === "function") {
      goBackFromTransaction();
    }
  });
  AppDom.qrOverlay.addEventListener("click", (event) => {
    if (event.target === AppDom.qrOverlay) {
      hideQrPanel();
    }
  });
  AppDom.addressInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") performLookup();
  });

  window.addEventListener("resize", () => {
    fitMetaAddressToWidth();
    fitBalanceBtcToWidth();
    refitLightningTruncatableFields();

    if (AppState.currentTxLookup && AppDom.txResultEl.classList.contains("show")) {
      setTxIdDisplay(AppState.currentTxLookup);
      fitTxValueBtcToWidth();
    }
  });

  const refreshDisplayedData = async () => {
    if (typeof updateBlockHeightTooltip === "function") {
      updateBlockHeightTooltip();
    }

    if (AppState.lastAppliedTxData && AppDom.txResultEl.classList.contains("show")) {
      applyTransactionData(AppState.lastAppliedTxData, { silent: true });
    }

    if (AppState.lastAppliedData && AppDom.resultEl.classList.contains("show")) {
      applyAddressData(AppState.lastAppliedData, { silent: true });
    }

    if (
      AppState.lastAppliedLnData?.kind === "channel" &&
      AppDom.lnChannelResultEl?.classList.contains("show")
    ) {
      applyLightningChannelData(AppState.lastAppliedLnData, { silent: true });
    }

    if (
      AppState.lastAppliedLnData?.kind === "address" &&
      AppDom.lnAddressResultEl?.classList.contains("show")
    ) {
      applyLightningAddressData(AppState.lastAppliedLnData, { silent: true });
    }

    if (
      AppState.lastAppliedLnData?.kind === "invoice" &&
      AppDom.lnInvoiceResultEl?.classList.contains("show")
    ) {
      applyLightningInvoiceData(AppState.lastAppliedLnData, { silent: true });
    }

    if (AppDom.invoiceGenerateBtn && !AppDom.invoiceGenerateBtn.disabled) {
      AppDom.invoiceGenerateBtn.textContent = t("lnInvoiceGenerate");
    }
  };

  onLanguageChange(() => {
    if (typeof updateFavoriteMenus === "function") updateFavoriteMenus();
    if (AppDom.lookupBtn.disabled) {
      AppDom.lookupBtn.textContent = t("loading");
    }
    void refreshDisplayedData().then(() => {
      if (typeof scheduleI18nFit === "function") {
        scheduleI18nFit();
      }
    });
  });

  if (typeof onCurrencyChange === "function") {
    onCurrencyChange(() => {
      void (async () => {
        if (
          typeof isPriceVisible === "function" &&
          isPriceVisible() &&
          typeof fetchFiatPrice === "function"
        ) {
          await fetchFiatPrice();
        }
        await refreshDisplayedData();
        if (typeof syncLivePricePolling === "function") {
          syncLivePricePolling();
        }
      })();
    });
  }
}

initApp();
bindAppEvents();