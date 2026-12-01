const NATIVE_HOST_NAME = "twitch_live_captions_host";

browser.runtime.onMessage.addListener((message) => {
  if (!message || typeof message.type !== "string") {
    return undefined;
  }

  if (message.type === "ENSURE_WHISPER_SERVER") {
    return browser.runtime
      .sendNativeMessage(NATIVE_HOST_NAME, {
        action: "ensure_server",
        wsUrl: message.wsUrl || "ws://127.0.0.1:8765"
      })
      .then((response) => response || { ok: true })
      .catch((err) => ({
        ok: false,
        error: err && err.message ? err.message : String(err)
      }));
  }

  if (message.type === "GET_ACTIVE_TAB_INFO") {
    return browser.tabs
      .query({ active: true, currentWindow: true })
      .then((tabs) => {
        const tab = tabs && tabs[0];
        return {
          ok: true,
          tabId: tab ? tab.id : null,
          supportsCaptureTab: typeof browser.tabs.captureTab === "function"
        };
      })
      .catch((err) => ({
        ok: false,
        error: err && err.message ? err.message : String(err)
      }));
  }

  return undefined;
});
