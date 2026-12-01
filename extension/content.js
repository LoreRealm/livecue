(() => {
  const DEFAULT_SETTINGS = {
    wsUrl: "ws://127.0.0.1:8765",
    autoStartCaptions: true,
    keepInsidePlayer: true,
    showIdleCaptions: true,
    captionFontSize: 20,
    captionBottomOffset: 112
  };
  const CONNECT_RETRY_DELAY_MS = 750;
  const CONNECT_MAX_ATTEMPTS = 15;
  const MOUNT_RETRY_DELAY_MS = 1200;
  const MOUNT_MAX_ATTEMPTS = 25;

  let settings = { ...DEFAULT_SETTINGS };
  let audioCtx = null;
  let workletNode = null;
  let mediaSource = null;
  let activeAudioTrackId = null;
  let isCapturing = false;
  let isStarting = false;
  let manualStopped = false;
  let autoStartTimerId = null;
  let socket = null;
  let startGeneration = 0;
  let pendingCaption = null;
  let rafId = null;
  let mountAttempts = 0;
  let remountTimerId = null;
  let observerTimerId = null;
  let lastHref = window.location.href;
  const hookedVideos = new WeakSet();

  function cleanupStaleOverlays() {
    for (const oldCaption of Array.from(document.querySelectorAll("#lc-caption-box"))) {
      if (oldCaption !== captionEl) {
        oldCaption.remove();
      }
    }
    for (const oldControls of Array.from(document.querySelectorAll("#lc-controls"))) {
      if (oldControls !== controlsEl) {
        oldControls.remove();
      }
    }
  }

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

  const optBtn = document.createElement("button");
  optBtn.className = "lc-btn";
  optBtn.textContent = "Options";
  optBtn.title = "Open LiveCue Settings";

  controlsEl.appendChild(statusPill);
  controlsEl.appendChild(toggleBtn);
  controlsEl.appendChild(urlBtn);
  controlsEl.appendChild(optBtn);

  function updateCaptionVisibility() {
    const idleHidden = !isCapturing && !isStarting && !settings.showIdleCaptions;
    captionEl.classList.toggle("lc-hidden", idleHidden);
    captionEl.style.fontSize = `${settings.captionFontSize}px`;
  }

  function setStatus(state, label) {
    statusPill.dataset.state = state;
    statusLabel.textContent = label;
    updateCaptionVisibility();
  }

  function findPlayerContext() {
    const fullscreenEl = document.fullscreenElement || document.mozFullScreenElement || null;
    const videos = Array.from(document.querySelectorAll("video"));
    const video =
      (fullscreenEl && fullscreenEl.querySelector && fullscreenEl.querySelector("video")) ||
      videos.find((v) => !v.paused && v.readyState >= 2) ||
      videos.find((v) => v.readyState >= 2) ||
      videos[0] ||
      null;

    const playerRoot =
      (fullscreenEl && (fullscreenEl.tagName === "VIDEO" ? fullscreenEl.parentElement : fullscreenEl)) ||
      (video && (
        video.closest('[data-a-player-type]') ||
        video.closest('[data-test-selector="video-player"]') ||
        video.closest(".video-player") ||
        video.closest(".persistent-player") ||
        video.closest(".video-js") ||
        video.parentElement
      )) ||
      document.querySelector('[data-a-player-type]') ||
      document.querySelector('[data-test-selector="video-player"]') ||
      document.querySelector(".video-player") ||
      null;

    const controlsBar =
      (playerRoot && playerRoot.querySelector('[data-a-target="player-controls-right-section"]')) ||
      document.querySelector('[data-a-target="player-controls-right-section"]') ||
      document.querySelector(".player-controls__right-control-group") ||
      document.querySelector(".vjs-control-bar") ||
      document.querySelector('[class*="right-control-group"]');

    return { video, controlsBar, playerRoot, videos };
  }

  function hookVideoEvents(videos) {
    for (const v of videos || []) {
      if (!v || hookedVideos.has(v)) continue;
      hookedVideos.add(v);
      const onVideoEvent = () => {
        mountOverlayElements();
        if (isCapturing && (!workletNode || (audioCtx && audioCtx.state === "suspended"))) {
          attachAudioPipeline(v, true).catch(() => {});
        }
        maybeAutoStartCaptions();
      };
      v.addEventListener("loadedmetadata", onVideoEvent);
      v.addEventListener("canplay", onVideoEvent);
      v.addEventListener("play", onVideoEvent);
      v.addEventListener("playing", onVideoEvent);
      v.addEventListener("timeupdate", onVideoEvent);
      v.addEventListener("volumechange", onVideoEvent);
    }
  }

  function getTimelineClearancePx(playerRoot) {
    let bottomObstacleTop = null;
    if (playerRoot && playerRoot.querySelectorAll && playerRoot.getBoundingClientRect) {
      const playerRect = playerRoot.getBoundingClientRect();
      const candidates = playerRoot.querySelectorAll(
        '[data-a-target="player-seekbar"], [class*="seekbar"], [class*="timeline"], [class*="scrubber"], [data-a-target="player-overlay-click-handler"] ~ * [class*="controls"], [class*="player-controls"]'
      );
      for (const el of candidates) {
        if (!el || el === controlsEl || controlsEl.contains(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 50 && r.height > 2 && r.height < 90 && r.bottom >= playerRect.bottom - 110) {
          if (bottomObstacleTop === null || r.top < bottomObstacleTop) {
            bottomObstacleTop = r.top;
          }
        }
      }
      if (bottomObstacleTop !== null) {
        return Math.max(0, Math.round(playerRect.bottom - bottomObstacleTop)) + 14;
      }
    }
    return 0;
  }

  function syncCaptionPositionToPlayer(playerRoot) {
    const rawOffset = Number(settings.captionBottomOffset);
    const configuredOffset = Number.isFinite(rawOffset) && rawOffset > 0
      ? rawOffset
      : DEFAULT_SETTINGS.captionBottomOffset;
    const clearanceFromTimeline = getTimelineClearancePx(playerRoot);
    const offset = Math.max(configuredOffset, clearanceFromTimeline);

    if (!settings.keepInsidePlayer || !playerRoot || !playerRoot.getBoundingClientRect) {
      captionEl.style.position = "fixed";
      captionEl.style.top = "auto";
      captionEl.style.bottom = `${offset}px`;
      captionEl.style.left = "50%";
      captionEl.style.transform = "translateX(-50%)";
      return;
    }

    const rect = playerRoot.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const parent = captionEl.parentElement;
    if (parent && parent === playerRoot) {
      // Anchor relative to the player container's bottom edge so scrolling the page never shifts vertical placement inside the player
      const maxOffsetInsidePlayer = Math.max(24, Math.round(rect.height - 28));
      const clampedOffset = Math.min(offset, maxOffsetInsidePlayer);
      captionEl.style.position = "absolute";
      captionEl.style.top = "auto";
      captionEl.style.bottom = `${clampedOffset}px`;
      captionEl.style.left = "50%";
      captionEl.style.transform = "translateX(-50%)";
      return;
    }

    const centerX = Math.round(rect.left + rect.width / 2);
    const desiredBottom = Math.max(24, Math.min(window.innerHeight - 24, Math.round(rect.bottom - offset)));
    captionEl.style.position = "fixed";
    captionEl.style.top = `${desiredBottom}px`;
    captionEl.style.bottom = "auto";
    captionEl.style.left = `${centerX}px`;
    captionEl.style.transform = "translate(-50%, -100%)";
  }

  function mountOverlayElements() {
    if (!document.body) return;
    cleanupStaleOverlays();

    const { controlsBar, playerRoot, videos } = findPlayerContext();
    hookVideoEvents(videos);

    const targetParent = settings.keepInsidePlayer && playerRoot ? playerRoot : document.body;

    if (captionEl.parentElement !== targetParent) {
      targetParent.appendChild(captionEl);
    }
    captionEl.classList.toggle("lc-player-scoped-caption", Boolean(settings.keepInsidePlayer && playerRoot));
    syncCaptionPositionToPlayer(settings.keepInsidePlayer ? playerRoot : null);
    updateCaptionVisibility();

    if (!captionEl.textContent) {
      captionEl.textContent = "LiveCue ready";
    }

    if (controlsBar && controlsEl.parentElement !== controlsBar) {
      controlsEl.classList.add("lc-in-player");
      controlsBar.insertBefore(controlsEl, controlsBar.firstChild);
    } else if (!controlsBar && controlsEl.parentElement !== document.body) {
      controlsEl.classList.remove("lc-in-player");
      document.body.appendChild(controlsEl);
    }

    if (remountTimerId !== null) {
      clearTimeout(remountTimerId);
      remountTimerId = null;
    }

    mountAttempts += 1;
    if ((!controlsBar || !playerRoot) && mountAttempts < MOUNT_MAX_ATTEMPTS) {
      remountTimerId = setTimeout(mountOverlayElements, MOUNT_RETRY_DELAY_MS);
    }
  }

  function maybeAutoStartCaptions() {
    if (!settings.autoStartCaptions || manualStopped || isCapturing || isStarting) return;
    const { video } = findPlayerContext();
    if (!video || video.readyState < 1) {
      if (autoStartTimerId === null) {
        autoStartTimerId = setTimeout(() => {
          autoStartTimerId = null;
          maybeAutoStartCaptions();
        }, 1200);
      }
      return;
    }
    if (video.paused) {
      if (!isCapturing && !isStarting) {
        setCaptionText("Click Play on video for captions");
        updateCaptionVisibility();
      }
      return;
    }
    startCaptions(true);
  }

  function scheduleRemountOnNavigation() {
    mountAttempts = 0;
    manualStopped = false;
    mountOverlayElements();
    maybeAutoStartCaptions();
  }

  function installSpaAndDomWatchers() {
    window.addEventListener("popstate", scheduleRemountOnNavigation);
    window.addEventListener("hashchange", scheduleRemountOnNavigation);
    document.addEventListener("fullscreenchange", scheduleRemountOnNavigation);
    window.addEventListener("resize", () => {
      const { playerRoot } = findPlayerContext();
      syncCaptionPositionToPlayer(settings.keepInsidePlayer ? playerRoot : null);
    });
    window.addEventListener("scroll", () => {
      const { playerRoot } = findPlayerContext();
      syncCaptionPositionToPlayer(settings.keepInsidePlayer ? playerRoot : null);
    }, { passive: true });

    const checkUrlInterval = setInterval(() => {
      if (window.location.href !== lastHref) {
        lastHref = window.location.href;
        scheduleRemountOnNavigation();
      }
    }, 600);

    window.addEventListener("unload", () => clearInterval(checkUrlInterval), { once: true });

    if (document.body && typeof MutationObserver !== "undefined") {
      const observer = new MutationObserver(() => {
        if (observerTimerId !== null) return;
        observerTimerId = setTimeout(() => {
          observerTimerId = null;
          const { controlsBar, playerRoot, videos } = findPlayerContext();
          hookVideoEvents(videos);
          const captionParent = settings.keepInsidePlayer && playerRoot ? playerRoot : document.body;
          const captionInExpectedParent = captionEl.parentElement === captionParent;
          const controlsInExpectedParent = controlsBar
            ? controlsEl.parentElement === controlsBar
            : controlsEl.parentElement === document.body;

          if (!captionInExpectedParent || !controlsInExpectedParent) {
            mountOverlayElements();
          } else {
            syncCaptionPositionToPlayer(settings.keepInsidePlayer ? playerRoot : null);
          }
          maybeAutoStartCaptions();
        }, 250);
      });

      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  function flushCaption() {
    rafId = null;
    if (pendingCaption !== null && captionEl.textContent !== pendingCaption) {
      captionEl.textContent = pendingCaption;
    }
    pendingCaption = null;
    const { playerRoot } = findPlayerContext();
    syncCaptionPositionToPlayer(settings.keepInsidePlayer ? playerRoot : null);
    updateCaptionVisibility();
  }

  function setCaptionText(nextText) {
    pendingCaption = nextText;
    if (rafId === null) {
      rafId = requestAnimationFrame(flushCaption);
    }
  }

  function loadStoredSettings() {
    if (typeof browser !== "undefined" && browser.storage && browser.storage.local) {
      browser.storage.local.get(DEFAULT_SETTINGS).then((res) => {
        settings = { ...DEFAULT_SETTINGS, ...(res || {}) };
        mountOverlayElements();
        maybeAutoStartCaptions();
      }).catch(() => {});

      if (browser.storage.onChanged) {
        browser.storage.onChanged.addListener((changes, area) => {
          if (area !== "local") return;
          for (const key of Object.keys(DEFAULT_SETTINGS)) {
            if (changes[key]) {
              settings[key] = changes[key].newValue;
            }
          }
          mountOverlayElements();
          if (settings.autoStartCaptions && !manualStopped && !isCapturing) {
            maybeAutoStartCaptions();
          }
        });
      }
    }
  }

  function saveStoredWsUrl(nextUrl) {
    settings.wsUrl = nextUrl;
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
        wsUrl: settings.wsUrl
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

  async function attachAudioPipeline(video, silentIfUnready) {
    if (!video || typeof video.captureStream !== "function") {
      if (!silentIfUnready) {
        setCaptionText("No capturable video element yet; waiting for stream...");
      }
      return false;
    }

    let stream = null;
    try {
      stream = video.captureStream();
    } catch (_) {
      return false;
    }

    const audioTracks = stream && typeof stream.getAudioTracks === "function"
      ? stream.getAudioTracks()
      : [];
    if (!audioTracks.length) {
      if (!silentIfUnready) {
        setCaptionText("Waiting for audio track on video stream...");
      }
      return false;
    }

    const track = audioTracks[0];
    if (workletNode && activeAudioTrackId === track.id && audioCtx && audioCtx.state === "running") {
      return true;
    }

    const hadExistingForSameTrack = Boolean(workletNode && activeAudioTrackId === track.id && audioCtx);
    if (!hadExistingForSameTrack) {
      teardownAudioPipeline();
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({
        sampleRate: 16000
      });
    }

    if (audioCtx.state === "suspended" && typeof audioCtx.resume === "function") {
      try { await audioCtx.resume(); } catch (_) {}
    }

    if (audioCtx.state !== "running") {
      if (!silentIfUnready) {
        setCaptionText("Click Play or interact with video to enable audio capture...");
      }
      return false;
    }

    if (!workletNode) {
      const workletUrl = (typeof browser !== "undefined" && browser.runtime && browser.runtime.getURL)
        ? browser.runtime.getURL("pcm-worklet.js")
        : "pcm-worklet.js";

      await audioCtx.audioWorklet.addModule(workletUrl);

      mediaSource = audioCtx.createMediaStreamSource(new MediaStream([track]));
      workletNode = new AudioWorkletNode(audioCtx, "pcm-capture-processor");
      activeAudioTrackId = track.id;

      workletNode.port.onmessage = (event) => {
        if (!isCapturing || !socket || socket.readyState !== WebSocket.OPEN) return;
        const samples = event.data;
        if (samples && samples.length) {
          socket.send(floatTo16BitPCM(samples));
        }
      };

      mediaSource.connect(workletNode);
      workletNode.connect(audioCtx.destination);
    }
    return true;
  }

  function teardownAudioPipeline() {
    activeAudioTrackId = null;
    if (workletNode) {
      workletNode.port.onmessage = null;
      try { workletNode.disconnect(); } catch (_) {}
      workletNode = null;
    }
    if (mediaSource) {
      try { mediaSource.disconnect(); } catch (_) {}
      mediaSource = null;
    }
    if (audioCtx) {
      try { audioCtx.close().catch(() => {}); } catch (_) {}
      audioCtx = null;
    }
  }

  async function startCaptions(isAutoStart = false) {
    manualStopped = false;
    if (autoStartTimerId !== null) {
      clearTimeout(autoStartTimerId);
      autoStartTimerId = null;
    }
    if (isStarting) {
      return;
    }

    mountOverlayElements();
    const gen = ++startGeneration;
    isStarting = true;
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
    let attached = false;
    try {
      attached = await attachAudioPipeline(video, isAutoStart);
    } catch (_) {
      attached = false;
    }

    if (gen !== startGeneration || !isCapturing) {
      isStarting = false;
      return;
    }

    await requestServerStart();
    if (gen !== startGeneration || !isCapturing) {
      isStarting = false;
      return;
    }

    try {
      const ws = await connectWebSocketWithRetry(settings.wsUrl, gen);
      isStarting = false;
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
          setCaptionText(`WebSocket error (${settings.wsUrl})`);
        }
      };

      socket.onclose = () => {
        if (isCapturing && gen === startGeneration) {
          setStatus("error", "Disconnected");
          setCaptionText("WebSocket disconnected");
        }
      };

      setStatus("listening", attached ? "Live" : "Live (Waiting for Audio)");
      setCaptionText(attached ? "Listening..." : "Connected; waiting for video audio...");
    } catch (err) {
      isStarting = false;
      if (isCapturing && gen === startGeneration) {
        setStatus("error", "Offline");
        setCaptionText(`Cannot reach server (${settings.wsUrl}). Run python livecue.py.`);
      }
    }
  }

  function stopCaptions(userInitiated = true) {
    if (userInitiated) {
      manualStopped = true;
    }
    startGeneration += 1;
    isStarting = false;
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
      stopCaptions(true);
    } else {
      startCaptions(false);
    }
  });

  urlBtn.addEventListener("click", () => {
    const next = window.prompt("Whisper WebSocket URL:", settings.wsUrl);
    if (next && next.trim()) {
      saveStoredWsUrl(next.trim());
      if (isCapturing) {
        startCaptions(false);
      }
    }
  });

  optBtn.addEventListener("click", () => {
    if (typeof browser !== "undefined" && browser.runtime && browser.runtime.openOptionsPage) {
      browser.runtime.openOptionsPage().catch(() => {});
    }
  });

  loadStoredSettings();
  mountOverlayElements();
  installSpaAndDomWatchers();
})();
