(() => {
  const DEFAULT_WS_URL = "ws://127.0.0.1:8765";
  const CONNECT_RETRY_DELAY_MS = 750;
  const CONNECT_MAX_ATTEMPTS = 15;
  const MOUNT_RETRY_DELAY_MS = 1500;
  const MOUNT_MAX_ATTEMPTS = 20;

  let audioCtx = null;
  let workletNode = null;
  let mediaSource = null;
  let isCapturing = false;
  let socket = null;
  let wsUrl = DEFAULT_WS_URL;
  let startGeneration = 0;
  let pendingCaption = null;
  let rafId = null;
  let mountAttempts = 0;

  const captionEl = document.createElement("div");
  captionEl.id = "lc-caption-box";
  captionEl.textContent = "LiveCue ready";

  const controlsEl = document.createElement("div");
  controlsEl.id = "lc-controls";

  const statusPill = document.createElement("span");
  statusPill.className = "lc-status-pill";
  statusPill.dataset.state = "idle";

  const statusDot = document.createElement("span");
  statusDot.className = "lc-dot";

  const statusLabel = document.createElement("span");
  statusLabel.textContent = "Idle";

  statusPill.appendChild(statusDot);
  statusPill.appendChild(statusLabel);

  const toggleBtn = document.createElement("button");
  toggleBtn.className = "lc-btn";
  toggleBtn.textContent = "Start Captions";

  const urlBtn = document.createElement("button");
  urlBtn.className = "lc-btn";
  urlBtn.textContent = "WS URL";
  urlBtn.title = "Configure Whisper WebSocket URL";

  controlsEl.appendChild(statusPill);
  controlsEl.appendChild(toggleBtn);
  controlsEl.appendChild(urlBtn);

  function setStatus(state, label) {
    statusPill.dataset.state = state;
    statusLabel.textContent = label;
  }

  function findPlayerContext() {
    const video = document.querySelector("video");
    const controlsBar =
      document.querySelector('[data-a-target="player-controls-right-section"]') ||
      document.querySelector(".player-controls__right-control-group") ||
      document.querySelector(".vjs-control-bar") ||
      document.querySelector('[class*="right-control-group"]');

    const playerRoot =
      (video && (
        video.closest('[data-a-player-type]') ||
        video.closest('[data-test-selector="video-player"]') ||
        video.closest(".video-player") ||
        video.closest(".video-js") ||
        video.parentElement
      )) ||
      null;

    return { video, controlsBar, playerRoot };
  }

  function mountOverlayElements() {
    if (!document.body) return;

    const { controlsBar, playerRoot } = findPlayerContext();

    if (playerRoot && captionEl.parentElement !== playerRoot) {
      captionEl.classList.add("lc-player-scoped-caption");
      playerRoot.appendChild(captionEl);
    } else if (!playerRoot && captionEl.parentElement !== document.body) {
      captionEl.classList.remove("lc-player-scoped-caption");
      document.body.appendChild(captionEl);
    }

    if (controlsBar && controlsEl.parentElement !== controlsBar) {
      controlsEl.classList.add("lc-in-player");
      controlsBar.insertBefore(controlsEl, controlsBar.firstChild);
    } else if (!controlsBar && controlsEl.parentElement !== document.body) {
      controlsEl.classList.remove("lc-in-player");
      document.body.appendChild(controlsEl);
    }

    mountAttempts += 1;
    if ((!controlsBar || !playerRoot) && mountAttempts < MOUNT_MAX_ATTEMPTS) {
      setTimeout(mountOverlayElements, MOUNT_RETRY_DELAY_MS);
    }
  }

  function flushCaption() {
    rafId = null;
    if (pendingCaption !== null && captionEl.textContent !== pendingCaption) {
      captionEl.textContent = pendingCaption;
    }
    pendingCaption = null;
  }

  function setCaptionText(nextText) {
    pendingCaption = nextText;
    if (rafId === null) {
      rafId = requestAnimationFrame(flushCaption);
    }
  }

  function loadStoredSettings() {
    if (typeof browser !== "undefined" && browser.storage && browser.storage.local) {
      browser.storage.local.get({ wsUrl: DEFAULT_WS_URL }).then((res) => {
        if (res && res.wsUrl) {
          wsUrl = res.wsUrl;
        }
      }).catch(() => {});
    }
  }

  function saveStoredWsUrl(nextUrl) {
    wsUrl = nextUrl;
    if (typeof browser !== "undefined" && browser.storage && browser.storage.local) {
      browser.storage.local.set({ wsUrl: nextUrl }).catch(() => {});
    }
  }

  function floatTo16BitPCM(float32Array) {
    const buffer = new ArrayBuffer(float32Array.length * 2);
    const view = new DataView(buffer);
    let offset = 0;
    for (let i = 0; i < float32Array.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buffer;
  }

  async function requestServerStart() {
    if (typeof browser === "undefined" || !browser.runtime || !browser.runtime.sendMessage) {
      return { ok: false, skipped: true };
    }
    try {
      return await browser.runtime.sendMessage({
        type: "ENSURE_WHISPER_SERVER",
        wsUrl
      });
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  }

  function connectWebSocketWithRetry(url, gen) {
    return new Promise((resolve, reject) => {
      let attempt = 0;

      function tryOnce() {
        if (!isCapturing || gen !== startGeneration) {
          reject(new Error("Cancelled"));
          return;
        }

        attempt += 1;
        const ws = new WebSocket(url);
        ws.binaryType = "arraybuffer";
        let settled = false;

        ws.onopen = () => {
          settled = true;
          resolve(ws);
        };

        const retryOrFail = (reason) => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch (_) {}
          if (attempt < CONNECT_MAX_ATTEMPTS && isCapturing && gen === startGeneration) {
            setStatus("connecting", `Retry ${attempt}/${CONNECT_MAX_ATTEMPTS}`);
            setCaptionText(`Waiting for server (${attempt}/${CONNECT_MAX_ATTEMPTS})...`);
            setTimeout(tryOnce, CONNECT_RETRY_DELAY_MS);
          } else {
            reject(new Error(reason));
          }
        };

        ws.onerror = () => retryOrFail(`Could not connect to ${url}`);
        ws.onclose = () => retryOrFail(`WebSocket closed (${url})`);
      }

      tryOnce();
    });
  }

  async function attachAudioPipeline(video) {
    if (!video || typeof video.captureStream !== "function") {
      setStatus("error", "No Video");
      setCaptionText("No capturable video element found");
      return false;
    }

    const stream = video.captureStream();
    const audioTracks = stream.getAudioTracks();
    if (!audioTracks.length) {
      setStatus("error", "Muted/No Audio");
      setCaptionText("No audio track on stream (unmute/play video)");
      return false;
    }

    audioCtx = new (window.AudioContext || window.webkitAudioContext)({
      sampleRate: 16000
    });

    const workletUrl = (typeof browser !== "undefined" && browser.runtime && browser.runtime.getURL)
      ? browser.runtime.getURL("pcm-worklet.js")
      : "pcm-worklet.js";

    await audioCtx.audioWorklet.addModule(workletUrl);

    mediaSource = audioCtx.createMediaStreamSource(new MediaStream([audioTracks[0]]));
    workletNode = new AudioWorkletNode(audioCtx, "pcm-capture-processor");

    workletNode.port.onmessage = (event) => {
      if (!isCapturing || !socket || socket.readyState !== WebSocket.OPEN) return;
      const samples = event.data;
      if (samples && samples.length) {
        socket.send(floatTo16BitPCM(samples));
      }
    };

    mediaSource.connect(workletNode);
    workletNode.connect(audioCtx.destination);
    return true;
  }

  function teardownAudioPipeline() {
    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
      workletNode = null;
    }
    if (mediaSource) {
      mediaSource.disconnect();
      mediaSource = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  }

  async function startCaptions() {
    mountOverlayElements();
    const gen = ++startGeneration;
    teardownAudioPipeline();
    if (socket) {
      try { socket.close(); } catch (_) {}
      socket = null;
    }

    isCapturing = true;
    toggleBtn.textContent = "Stop Captions";
    toggleBtn.classList.add("lc-active");
    setStatus("connecting", "Connecting");
    setCaptionText("Connecting...");

    const { video } = findPlayerContext();
    const attached = await attachAudioPipeline(video);
    if (!attached || gen !== startGeneration) {
      stopCaptions();
      return;
    }

    await requestServerStart();
    if (gen !== startGeneration || !isCapturing) {
      return;
    }

    try {
      const ws = await connectWebSocketWithRetry(wsUrl, gen);
      if (gen !== startGeneration || !isCapturing) {
        try { ws.close(); } catch (_) {}
        return;
      }

      socket = ws;
      socket.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.transcript) {
            setCaptionText(data.transcript);
          }
        } catch {
          setCaptionText(String(event.data));
        }
      };

      socket.onerror = () => {
        if (isCapturing && gen === startGeneration) {
          setStatus("error", "WS Error");
          setCaptionText(`WebSocket error (${wsUrl})`);
        }
      };

      socket.onclose = () => {
        if (isCapturing && gen === startGeneration) {
          setStatus("error", "Disconnected");
          setCaptionText("WebSocket disconnected");
        }
      };

      setStatus("listening", "Live");
      setCaptionText("Listening...");
    } catch (err) {
      if (isCapturing && gen === startGeneration) {
        setStatus("error", "Offline");
        setCaptionText(`Cannot reach server (${wsUrl}). Run python livecue.py.`);
      }
    }
  }

  function stopCaptions() {
    startGeneration += 1;
    isCapturing = false;
    toggleBtn.textContent = "Start Captions";
    toggleBtn.classList.remove("lc-active");
    setStatus("idle", "Idle");
    teardownAudioPipeline();
    if (socket) {
      try { socket.close(); } catch (_) {}
      socket = null;
    }
    setCaptionText("LiveCue ready");
  }

  toggleBtn.addEventListener("click", () => {
    if (isCapturing) {
      stopCaptions();
    } else {
      startCaptions();
    }
  });

  urlBtn.addEventListener("click", () => {
    const next = window.prompt("Whisper WebSocket URL:", wsUrl);
    if (next && next.trim()) {
      saveStoredWsUrl(next.trim());
      if (isCapturing) {
        startCaptions();
      }
    }
  });

  loadStoredSettings();
  mountOverlayElements();
})();
