// combined storage sound filter and boost chain and ui controller on youtube pages
(() => {
  // saves and loads presets and per video time rules in local storage
  class MuffleStorage {
    static async getPresets() {
      const data = await chrome.storage.local.get("presets");
      if (!data.presets) {
        const defaults = {
          "Flat (Normal)": { sub: 0, bass: 0, mid: 0, highMid: 0, treble: 0 },
          "Through a Wall": { sub: -2, bass: -6, mid: -24, highMid: -38, treble: -40 },
          "Underwater": { sub: 2, bass: -10, mid: -32, highMid: -40, treble: -40 },
          "Bass Boost": { sub: 10, bass: 8, mid: -2, highMid: 0, treble: 2 },
          "Full Boost": { sub: 6, bass: 6, mid: 4, highMid: 5, treble: 6 }
        };
        await chrome.storage.local.set({ presets: defaults });
        return defaults;
      }
      return data.presets;
    }

    static async savePreset(name, gains) {
      const cleanName = String(name || "").trim();
      if (!cleanName) return this.getPresets();

      const presets = await this.getPresets();
      presets[cleanName] = {
        sub: Number(gains.sub ?? 0),
        bass: Number(gains.bass ?? 0),
        mid: Number(gains.mid ?? 0),
        highMid: Number(gains.highMid ?? 0),
        treble: Number(gains.treble ?? 0)
      };
      await chrome.storage.local.set({ presets });
      return presets;
    }

    static async deletePreset(name) {
      const cleanName = String(name || "").trim();
      const presets = await this.getPresets();
      if (cleanName && cleanName in presets) {
        delete presets[cleanName];
        await chrome.storage.local.set({ presets });
      }
      return presets;
    }

    static async getVideoSchedule(videoId) {
      if (!videoId) return [];
      const data = await chrome.storage.local.get("schedules");
      const schedules = data.schedules || {};
      return Array.isArray(schedules[videoId]) ? schedules[videoId] : [];
    }

    static async saveVideoSchedule(videoId, scheduleList) {
      if (!videoId) return [];
      const data = await chrome.storage.local.get("schedules");
      const schedules = data.schedules || {};
      // sorts rules by time so playback checks stay in order
      const sorted = [...scheduleList].sort((a, b) => a.time - b.time);
      schedules[videoId] = sorted;
      await chrome.storage.local.set({ schedules });
      return sorted;
    }
  }

  // handles audio filter chain boost limiter and video element connection
  class MuffleAudioEngine {
    constructor() {
      this.ctx = null;
      this.video = null;
      this.isActive = false;
      this.limiterEnabled = true;
      this.filters = {};
      this.chainInput = null;
      this.chainOutput = null;
      this.limiter = null;

      // tracks video elements that already have a media source node
      this.hookedVideos = new WeakMap();

      // five frequency parts for muffle cuts or frequency boosts
      this.bands = [
        { id: "sub", label: "Sub Bass (60Hz)", freq: 60, type: "lowshelf" },
        { id: "bass", label: "Bass (230Hz)", freq: 230, type: "peaking" },
        { id: "mid", label: "Mids / Vocals (910Hz)", freq: 910, type: "peaking" },
        { id: "highMid", label: "Presence (3.6kHz)", freq: 3600, type: "peaking" },
        { id: "treble", label: "Air / Treble (10kHz)", freq: 10000, type: "highshelf" }
      ];

      // zero db is normal negative cuts sound positive boosts sound
      this.currentGains = { sub: 0, bass: 0, mid: 0, highMid: 0, treble: 0 };
    }

    _ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume();
      }
    }

    _buildFilterChain() {
      this.filters = {};
      let firstNode = null;
      let prevNode = null;

      // links all five filter nodes in a row
      this.bands.forEach((band) => {
        const filter = this.ctx.createBiquadFilter();
        filter.type = band.type;
        filter.frequency.value = band.freq;
        filter.Q.value = 1.0;
        filter.gain.value = 0;

        if (!firstNode) firstNode = filter;
        if (prevNode) prevNode.connect(filter);
        prevNode = filter;
        this.filters[band.id] = filter;
      });

      // safety limiter catches heavy boosts so peaks do not clip harsh
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -6;
      this.limiter.knee.value = 12;
      this.limiter.ratio.value = 8;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.15;

      this.chainInput = firstNode;
      this.chainOutput = prevNode;
    }

    _rewireOutput() {
      if (!this.ctx || !this.chainOutput || !this.limiter) return;
      try {
        this.chainOutput.disconnect();
        this.limiter.disconnect();
      } catch (_) {}

      if (this.isActive && this.limiterEnabled) {
        this.chainOutput.connect(this.limiter);
        this.limiter.connect(this.ctx.destination);
      } else {
        this.chainOutput.connect(this.ctx.destination);
      }
    }

    setLimiterEnabled(enabled) {
      this.limiterEnabled = Boolean(enabled);
      this._rewireOutput();
    }

    _attachToVideo(videoEl) {
      this._ensureContext();

      if (!this.chainInput || !this.chainOutput) {
        this._buildFilterChain();
      }

      // removes old connection when video tag changes
      if (this.video && this.video !== videoEl) {
        const oldSource = this.hookedVideos.get(this.video);
        if (oldSource) {
          try {
            oldSource.disconnect();
          } catch (_) {}
        }
      }

      let sourceNode = this.hookedVideos.get(videoEl);
      if (!sourceNode) {
        // media element source can only be created once per video element
        sourceNode = this.ctx.createMediaElementSource(videoEl);
        this.hookedVideos.set(videoEl, sourceNode);
      }

      try {
        sourceNode.disconnect();
      } catch (_) {}

      sourceNode.connect(this.chainInput);
      this._rewireOutput();
      this.video = videoEl;
    }

    init() {
      const videoEl = document.querySelector("video");
      if (!videoEl) return false;

      if (this.video === videoEl && this.chainInput && this.chainOutput) {
        this._ensureContext();
        this._rewireOutput();
        return true;
      }

      try {
        this._attachToVideo(videoEl);
        return true;
      } catch (err) {
        console.warn("[MuffleAudioEngine] video attach failed:", err);
        return false;
      }
    }

    start() {
      if (!this.init()) return false;
      this._ensureContext();
      this.isActive = true;
      this._rewireOutput();
      this.applyGains(this.currentGains);
      return true;
    }

    pause() {
      this.isActive = false;
      if (!this.ctx) return;

      // moves gains back to zero smoothly so there is no sharp pop
      Object.values(this.filters).forEach((filter) => {
        filter.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
      });
      this._rewireOutput();
    }

    setBandGain(bandId, dbValue) {
      const numeric = Number(dbValue);
      if (Number.isNaN(numeric) || !(bandId in this.currentGains)) return;

      const clamped = Math.max(-40, Math.min(22, numeric));
      this.currentGains[bandId] = clamped;
      if (this.isActive && this.filters[bandId] && this.ctx) {
        this.filters[bandId].gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.03);
      }
    }

    applyGains(gainsObj) {
      if (!gainsObj) return;
      Object.keys(this.currentGains).forEach((bandId) => {
        if (bandId in gainsObj) {
          this.setBandGain(bandId, gainsObj[bandId]);
        }
      });
    }
  }

  const engine = new MuffleAudioEngine();
  let uiContainer = null;
  let uiCreationPromise = null;
  let currentVideoId = null;
  let presets = {};
  let schedule = [];
  let lastAppliedRuleIndex = -1;
  const bandLockedState = { sub: false, bass: false, mid: false, highMid: false, treble: false };

  function getVideoId() {
    const params = new URLSearchParams(window.location.search);
    return params.get("v");
  }

  function formatTime(sec) {
    const safeSec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(safeSec / 60);
    const s = (safeSec % 60).toFixed(1).padStart(4, "0");
    return `${m}:${s}`;
  }

  function formatDbValue(val) {
    const num = Number(val);
    if (Number.isNaN(num)) return "0";
    return String(Number(num.toFixed(4)));
  }

  function clampDb(val) {
    return Math.max(-40, Math.min(22, val));
  }

  function resizeDynamicInput(inputEl) {
    if (!inputEl) return;
    const len = Math.max(2, String(inputEl.value || "").length + 1);
    inputEl.style.width = `${Math.min(10, len)}ch`;
  }

  async function loadUITemplate() {
    const url = chrome.runtime.getURL("ui.html");
    const response = await fetch(url);
    return response.text();
  }

  function ensureDeletePresetButton() {
    const loadBtn = document.getElementById("muffle-load-preset");
    if (!loadBtn || document.getElementById("muffle-delete-preset")) return;

    const delBtn = document.createElement("button");
    delBtn.id = "muffle-delete-preset";
    delBtn.className = "muffle-btn danger";
    delBtn.textContent = "delete preset";
    delBtn.style.marginLeft = "4px";
    loadBtn.parentNode.insertBefore(delBtn, loadBtn.nextSibling);
  }

  async function createUI() {
    if (uiContainer) return uiContainer;
    if (uiCreationPromise) return uiCreationPromise;

    uiCreationPromise = (async () => {
      presets = await MuffleStorage.getPresets();
      const html = await loadUITemplate();

      const el = document.createElement("div");
      el.id = "yt-muffle-hud";
      el.style.display = "none";
      el.innerHTML = html;

      document.body.appendChild(el);
      uiContainer = el;

      ensureDeletePresetButton();
      renderSliders();
      refreshPresetDropdowns();
      bindUIEvents();
      makeDraggable(uiContainer, document.getElementById("yt-muffle-header"));
      return uiContainer;
    })();

    try {
      return await uiCreationPromise;
    } finally {
      uiCreationPromise = null;
    }
  }

  function setBandLocked(bandId, locked, valOverride = null) {
    bandLockedState[bandId] = Boolean(locked);
    const slider = document.getElementById(`slider-${bandId}`);
    const input = document.getElementById(`val-${bandId}`);
    const labelSpan = document.getElementById(`locked-label-${bandId}`);
    const lockBtn = document.getElementById(`lock-${bandId}`);
    if (!input || !labelSpan || !lockBtn) return;

    const currentVal = valOverride !== null ? clampDb(Number(valOverride)) : clampDb(Number(input.value || 0));
    const formatted = formatDbValue(currentVal);

    if (bandLockedState[bandId]) {
      engine.setBandGain(bandId, currentVal);
      if (slider) slider.value = Math.min(18, currentVal);
      input.value = formatted;
      input.style.display = "none";
      labelSpan.textContent = `${formatted} db`;
      labelSpan.style.display = "inline";
      lockBtn.textContent = "unlock";
      lockBtn.classList.add("active");
    } else {
      input.style.display = "inline-block";
      labelSpan.style.display = "none";
      input.value = formatted;
      resizeDynamicInput(input);
      lockBtn.textContent = "lock";
      lockBtn.classList.remove("active");
    }
  }

  function renderSliders() {
    const container = document.getElementById("muffle-sliders");
    if (!container) return;
    container.innerHTML = "";

    engine.bands.forEach((band) => {
      const div = document.createElement("div");
      div.className = "band-control";
      div.innerHTML = `
        <div class="band-label" style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
          <span>${band.label}</span>
          <span style="display:inline-flex; align-items:center; gap:4px;">
            <input type="text" id="val-${band.id}" value="0" aria-label="${band.label} db" style="width:3ch; min-width:3ch; padding:1px 4px; font-size:11px; background:#181818; color:#fff; border:1px solid #444; border-radius:3px;">
            <span id="locked-label-${band.id}" style="display:none; font-size:11px;">0 db</span>
            <button type="button" id="lock-${band.id}" class="muffle-btn" style="padding:1px 6px; font-size:10px;">lock</button>
          </span>
        </div>
        <input type="range" id="slider-${band.id}" min="-40" max="18" step="1" value="0">
      `;
      container.appendChild(div);

      const slider = div.querySelector(`#slider-${band.id}`);
      const textInput = div.querySelector(`#val-${band.id}`);
      const lockBtn = div.querySelector(`#lock-${band.id}`);

      resizeDynamicInput(textInput);

      slider.addEventListener("input", (e) => {
        const val = clampDb(Number(e.target.value));
        engine.setBandGain(band.id, val);
        const formatted = formatDbValue(val);
        textInput.value = formatted;
        resizeDynamicInput(textInput);
        if (bandLockedState[band.id]) {
          const labelSpan = document.getElementById(`locked-label-${band.id}`);
          if (labelSpan) labelSpan.textContent = `${formatted} db`;
        }
      });

      textInput.addEventListener("input", (e) => {
        resizeDynamicInput(e.target);
        const raw = e.target.value.trim();
        if (raw === "" || raw === "-" || raw === "." || raw === "-.") return;
        const parsed = Number(raw);
        if (Number.isNaN(parsed)) return;
        const clamped = clampDb(parsed);
        if (clamped !== parsed) {
          e.target.value = formatDbValue(clamped);
          resizeDynamicInput(e.target);
        }
        engine.setBandGain(band.id, clamped);
        if (slider) slider.value = Math.min(18, clamped);
      });

      textInput.addEventListener("blur", (e) => {
        const parsed = Number(e.target.value.trim());
        const clamped = Number.isNaN(parsed) ? 0 : clampDb(parsed);
        const formatted = formatDbValue(clamped);
        e.target.value = formatted;
        resizeDynamicInput(e.target);
        engine.setBandGain(band.id, clamped);
        if (slider) slider.value = Math.min(18, clamped);
      });

      lockBtn.addEventListener("click", () => {
        setBandLocked(band.id, !bandLockedState[band.id]);
      });
    });
  }

  function syncSlidersToGains(gains) {
    Object.keys(gains).forEach((bandId) => {
      const clamped = clampDb(Number(gains[bandId]));
      const formatted = formatDbValue(clamped);
      const slider = document.getElementById(`slider-${bandId}`);
      const input = document.getElementById(`val-${bandId}`);
      const labelSpan = document.getElementById(`locked-label-${bandId}`);

      if (slider) slider.value = Math.min(18, clamped);
      if (input) {
        input.value = formatted;
        resizeDynamicInput(input);
      }
      if (labelSpan) {
        labelSpan.textContent = `${formatted} db`;
      }
    });
  }

  function refreshPresetDropdowns() {
    const select1 = document.getElementById("muffle-preset-select");
    const select2 = document.getElementById("muffle-auto-preset");
    if (!select1 || !select2) return;

    const prev1 = select1.value;
    const prev2 = select2.value;

    select1.innerHTML = "";
    select2.innerHTML = "";

    Object.keys(presets).forEach((name) => {
      select1.add(new Option(name, name));
      select2.add(new Option(name, name));
    });

    if (presets[prev1]) select1.value = prev1;
    if (presets[prev2]) select2.value = prev2;
  }

  async function syncVideoState(force = false) {
    const vid = getVideoId();
    if (!force && vid === currentVideoId) return;

    currentVideoId = vid;
    lastAppliedRuleIndex = -1;
    schedule = vid ? await MuffleStorage.getVideoSchedule(vid) : [];
    renderScheduleList();

    // reconnects active engine when moving to another video
    if (engine.isActive) {
      engine.init();
    }
  }

  function renderScheduleList() {
    const list = document.getElementById("muffle-schedule-list");
    if (!list) return;
    list.innerHTML = "";

    if (!currentVideoId) {
      list.innerHTML = `<div style="color:#888; font-size:11px;">no active video id found</div>`;
      return;
    }

    schedule.forEach((item, index) => {
      const row = document.createElement("div");
      row.className = "schedule-item";

      const textSpan = document.createElement("span");
      const timeStrong = document.createElement("b");
      timeStrong.textContent = formatTime(item.time);
      textSpan.appendChild(timeStrong);
      textSpan.appendChild(document.createTextNode(` -> ${item.presetName}`));

      const delBtn = document.createElement("button");
      delBtn.className = "muffle-btn danger";
      delBtn.style.padding = "1px 5px";
      delBtn.textContent = "x";
      delBtn.addEventListener("click", async () => {
        schedule.splice(index, 1);
        lastAppliedRuleIndex = -1;
        schedule = await MuffleStorage.saveVideoSchedule(currentVideoId, schedule);
        renderScheduleList();
      });

      row.appendChild(textSpan);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
  }

  function bindUIEvents() {
    document.getElementById("muffle-close-btn").addEventListener("click", () => {
      uiContainer.style.display = "none";
    });

    const powerBtn = document.getElementById("muffle-toggle-power");
    const statusText = document.getElementById("muffle-status");
    const limiterBtn = document.getElementById("muffle-limiter-btn");

    limiterBtn.addEventListener("click", () => {
      const nextState = !engine.limiterEnabled;
      engine.setLimiterEnabled(nextState);
      limiterBtn.textContent = nextState ? "limiter on" : "limiter off";
      limiterBtn.classList.toggle("active", nextState);
    });

    powerBtn.addEventListener("click", () => {
      if (!engine.isActive) {
        const started = engine.start();
        if (!started) {
          statusText.textContent = "no video";
          statusText.style.color = "#e06c75";
          return;
        }
        powerBtn.textContent = "pause engine";
        powerBtn.classList.add("active");
        statusText.textContent = "active";
        statusText.style.color = "#00d1b2";
        lastAppliedRuleIndex = -1;
      } else {
        engine.pause();
        powerBtn.textContent = "start engine";
        powerBtn.classList.remove("active");
        statusText.textContent = "paused";
        statusText.style.color = "#888";
      }
    });

    document.getElementById("muffle-load-preset").addEventListener("click", () => {
      const name = document.getElementById("muffle-preset-select").value;
      if (presets[name]) {
        engine.applyGains(presets[name]);
        syncSlidersToGains(presets[name]);
        Object.keys(presets[name]).forEach((bandId) => {
          if (bandLockedState[bandId]) {
            setBandLocked(bandId, true, presets[name][bandId]);
          }
        });
      }
    });

    const deletePresetBtn = document.getElementById("muffle-delete-preset");
    if (deletePresetBtn) {
      deletePresetBtn.addEventListener("click", async () => {
        const select1 = document.getElementById("muffle-preset-select");
        const name = select1 ? select1.value : "";
        if (!name) return;
        presets = await MuffleStorage.deletePreset(name);
        refreshPresetDropdowns();
      });
    }

    document.getElementById("muffle-save-preset").addEventListener("click", async () => {
      const nameInput = document.getElementById("muffle-new-preset-name");
      const name = nameInput.value.trim();
      if (!name) return;
      presets = await MuffleStorage.savePreset(name, engine.currentGains);
      nameInput.value = "";
      refreshPresetDropdowns();
      document.getElementById("muffle-preset-select").value = name;
      document.getElementById("muffle-auto-preset").value = name;
    });

    document.getElementById("muffle-now-btn").addEventListener("click", () => {
      const video = document.querySelector("video");
      if (video) {
        document.getElementById("muffle-time-input").value = video.currentTime.toFixed(1);
      }
    });

    document.getElementById("muffle-add-rule").addEventListener("click", async () => {
      await syncVideoState(false);
      if (!currentVideoId) return;

      const timeVal = parseFloat(document.getElementById("muffle-time-input").value);
      const presetName = document.getElementById("muffle-auto-preset").value;
      if (Number.isNaN(timeVal) || timeVal < 0 || !presetName) return;

      schedule.push({ time: timeVal, presetName });
      lastAppliedRuleIndex = -1;
      schedule = await MuffleStorage.saveVideoSchedule(currentVideoId, schedule);
      renderScheduleList();
    });
  }

  // catches page swaps inside youtube without a full reload
  window.addEventListener("yt-navigate-finish", () => {
    syncVideoState(false);
  });

  // checks current playback time so seeking or looper extensions still hit rules right
  setInterval(() => {
    if (getVideoId() !== currentVideoId) {
      syncVideoState(false);
    }

    if (!engine.isActive || schedule.length === 0) return;
    const video = document.querySelector("video");
    if (!video || video.paused) return;

    if (engine.video !== video) {
      engine.init();
    }

    const now = video.currentTime;
    let targetRuleIndex = -1;

    for (let i = 0; i < schedule.length; i++) {
      if (now >= schedule[i].time) {
        targetRuleIndex = i;
      } else {
        break;
      }
    }

    if (targetRuleIndex !== -1 && targetRuleIndex !== lastAppliedRuleIndex) {
      lastAppliedRuleIndex = targetRuleIndex;
      const rule = schedule[targetRuleIndex];
      if (presets[rule.presetName]) {
        engine.applyGains(presets[rule.presetName]);
        syncSlidersToGains(presets[rule.presetName]);
        Object.keys(presets[rule.presetName]).forEach((bandId) => {
          if (bandLockedState[bandId]) {
            setBandLocked(bandId, true, presets[rule.presetName][bandId]);
          }
        });
      }
    }
  }, 150);

  function makeDraggable(el, handle) {
    let offsetX = 0, offsetY = 0, startX = 0, startY = 0;
    handle.onmousedown = (e) => {
      e.preventDefault();
      startX = e.clientX;
      startY = e.clientY;
      document.onmousemove = (moveEvent) => {
        offsetX = startX - moveEvent.clientX;
        offsetY = startY - moveEvent.clientY;
        startX = moveEvent.clientX;
        startY = moveEvent.clientY;
        el.style.top = `${el.offsetTop - offsetY}px`;
        el.style.left = `${el.offsetLeft - offsetX}px`;
        el.style.right = "auto";
      };
      document.onmouseup = () => {
        document.onmousemove = null;
        document.onmouseup = null;
      };
    };
  }

  chrome.runtime.onMessage.addListener(async (msg) => {
    if (msg.action === "TOGGLE_UI") {
      const el = await createUI();
      await syncVideoState(false);
      el.style.display = el.style.display === "none" ? "block" : "none";
    }
  });
})();