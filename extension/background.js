const DEFAULT_SETTINGS = {
  wsUrl: "ws://127.0.0.1:8765",
  autoStartCaptions: true,
  keepInsidePlayer: true,
  showIdleCaptions: true,
  captionFontSize: 20,
  captionBottomOffset: 104
};

const NATIVE_HOST_NAME = "twitch_live_captions_host";

browser.runtime.onInstalled.addListener(async (details) => {
  try {
    const existing = await browser.storage.local.get(DEFAULT_SETTINGS);
    const merged = { ...DEFAULT_SETTINGS, ...(existing || {}) };
    if (details && details.reason === "install") {
      merged.autoStartCaptions = true;
    }
    await browser.storage.local.set(merged);
    if (details && details.reason === "install" && browser.runtime.openOptionsPage) {
      await browser.runtime.openOptionsPage();
    }
  } catch (_) {}
});

browser.runtime.onMessage.addListener((message) => {
  if (!message || message.type !== "ENSURE_WHISPER_SERVER") {
    return Promise.resolve({ ok: false, ignored: true });
  }
  if (!browser.runtime.sendNativeMessage) {
    return Promise.resolve({ ok: false, reason: "nativeMessaging unavailable" });
  }
  try {
    return browser.runtime
      .sendNativeMessage(NATIVE_HOST_NAME, {
        action: "ensure_server",
        wsUrl: message.wsUrl || DEFAULT_SETTINGS.wsUrl
      })
      .then((resp) => ({ ok: true, response: resp }))
      .catch((err) => ({ ok: false, error: err && err.message ? err.message : String(err) }));
  } catch (err) {
    return Promise.resolve({ ok: false, error: err && err.message ? err.message : String(err) });
  }
});
