(() => {
  const DEFAULTS = {
    wsUrl: "ws://127.0.0.1:8765",
    autoStartCaptions: true,
    keepInsidePlayer: true,
    showIdleCaptions: true,
    captionFontSize: 20,
    captionBottomOffset: 92
  };

  const els = {
    autoStartCaptions: document.getElementById("autoStartCaptions"),
    keepInsidePlayer: document.getElementById("keepInsidePlayer"),
    showIdleCaptions: document.getElementById("showIdleCaptions"),
    wsUrl: document.getElementById("wsUrl"),
    captionFontSize: document.getElementById("captionFontSize"),
    captionBottomOffset: document.getElementById("captionBottomOffset"),
    saveBtn: document.getElementById("saveBtn"),
    resetBtn: document.getElementById("resetBtn"),
    statusMsg: document.getElementById("status-msg")
  };

  function showSaved(text) {
    els.statusMsg.textContent = text;
    setTimeout(() => {
      if (els.statusMsg.textContent === text) {
        els.statusMsg.textContent = "";
      }
    }, 2500);
  }

  function applyToForm(cfg) {
    els.autoStartCaptions.checked = Boolean(cfg.autoStartCaptions);
    els.keepInsidePlayer.checked = Boolean(cfg.keepInsidePlayer);
    els.showIdleCaptions.checked = Boolean(cfg.showIdleCaptions);
    els.wsUrl.value = cfg.wsUrl || DEFAULTS.wsUrl;
    els.captionFontSize.value = Number(cfg.captionFontSize) || DEFAULTS.captionFontSize;
    els.captionBottomOffset.value = Number(cfg.captionBottomOffset) || DEFAULTS.captionBottomOffset;
  }

  function readFromForm() {
    const rawUrl = (els.wsUrl.value || "").trim();
    const fontSize = Math.max(14, Math.min(42, parseInt(els.captionFontSize.value, 10) || DEFAULTS.captionFontSize));
    const bottomOffset = Math.max(24, Math.min(260, parseInt(els.captionBottomOffset.value, 10) || DEFAULTS.captionBottomOffset));
    return {
      wsUrl: rawUrl || DEFAULTS.wsUrl,
      autoStartCaptions: Boolean(els.autoStartCaptions.checked),
      keepInsidePlayer: Boolean(els.keepInsidePlayer.checked),
      showIdleCaptions: Boolean(els.showIdleCaptions.checked),
      captionFontSize: fontSize,
      captionBottomOffset: bottomOffset
    };
  }

  browser.storage.local.get(DEFAULTS).then((cfg) => {
    applyToForm({ ...DEFAULTS, ...(cfg || {}) });
  }).catch(() => applyToForm(DEFAULTS));

  els.saveBtn.addEventListener("click", () => {
    const next = readFromForm();
    browser.storage.local.set(next).then(() => {
      applyToForm(next);
      showSaved("Settings saved");
    }).catch(() => {});
  });

  els.resetBtn.addEventListener("click", () => {
    browser.storage.local.set(DEFAULTS).then(() => {
      applyToForm(DEFAULTS);
      showSaved("Defaults restored");
    }).catch(() => {});
  });
})();
