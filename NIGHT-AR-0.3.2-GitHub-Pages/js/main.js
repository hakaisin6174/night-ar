import { createCamera } from "./camera.js";
import { createLocationSensor, gpsWarnings } from "./location.js";
import { createOrientationSensor, hasPose, hasFullPose, normalizeDegrees, POSE_MAX_AGE_MS, readScreenRotation } from "./orientation.js";
import { createCompass, directionName, SHORT_DIRECTIONS } from "./compass.js";
import { createDiagnostics, drawAccuracy, saveJson, SENSOR_NAMES } from "./debug.js";

import { setupAR } from "./ar.js";
const ar=setupAR(stop);
const VERSION = "0.3.2";
const unavailable = "取得不可";
const stateLabels = { idle: "未起動", pending: "許可待ち", active: "動作中", degraded: "精度低下", unavailable, error: "エラー" };
const sensorLabels = { camera: "カメラ", gps: "GPS", compass: "コンパス", orientation: "姿勢" };
const headingSources = { "webkit-top": "iOS 磁北コンパスと姿勢", "webkit-aligned": "直近の磁北基準と現在の姿勢", absolute: "絶対姿勢" };
const byId = id => document.getElementById(id);
const timeFormatter = new Intl.DateTimeFormat("ja-JP", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const availableTime = value => Number.isFinite(value) ? timeFormatter.format(value) : unavailable;
const format = (value, digits, units = "") => Number.isFinite(value) ? `${value.toFixed(digits)}${units}` : unavailable;
const precision = (value, unit) => Number.isFinite(value) ? `±${value.toFixed(1)}${unit}` : unavailable;
const states = {};
const diagnostics = createDiagnostics();
const compass = createCompass();
const streamSources = ["orientation", "absoluteOrientation"];
const latestMotion = {};
const latestHeading = {};
const strip = byId("compass-strip");
const pixelsPerDegree = 3;
const video = byId("camera");
const scene = byId("scene");
const canStart = window.isSecureContext && window.top === window;
const debugPanel = byId("debug-panel");
const debugToggle = byId("debug-toggle");
let running = false;
let motionListeningSince = null;
let poseUpdatedAt = null;
let position = null;
let gpsProblem = null;
let animationFrame = null;
let refreshTimer = null;
let screenRotation = readScreenRotation(window);
let visibleWarnings = "";
let displayedErrors = "";
let displayedChartPoint = null;

function write(id, value) {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
}

for (let angle = -135; angle <= 495; angle += 15) {
  const tick = document.createElement("div");
  tick.className = "compass-mark";
  tick.style.left = `${angle * pixelsPerDegree}px`;
  if (angle % 45 === 0) {
    tick.classList.add("major");
    const label = document.createElement("span");
    label.textContent = SHORT_DIRECTIONS[normalizeDegrees(angle) / 45];
    tick.append(label);
  }
  strip.append(tick);
}

function scheduleRender() {
  if (animationFrame !== null) return;
  animationFrame = requestAnimationFrame(() => {
    animationFrame = null;
    render();
  });
}

function setState(key, value, message = null, code = null) {
  const previous = states[key];
  if (!previous || previous.value !== value || previous.message !== message) {
    states[key] = { value, label: stateLabels[value], message };
  }
  if (code) diagnostics.log(key, code, message);
  scheduleRender();
}

const camera = createCamera(video, navigator.mediaDevices, {
  state(key, message, code) { setState("camera", key, message, code); },
  sample(metadata) { diagnostics.sample("camera", metadata); },
  frame(now) { diagnostics.mark("camera", now); }
});

const gps = createLocationSensor(navigator.geolocation, {
  state(key, message, code, keepWatching = false) {
    ar.speed.lost(message || "測位待ち");
    gpsProblem = keepWatching ? message : null;
    if (!keepWatching && key !== "pending") position = null;
    setState("gps", key, message, code);
  },
  sample(data) {
    data.receivedAt=Date.now();
    position = data;
    ar.speed.sample(data);
    gpsProblem = null;
    diagnostics.sample("gps", data);
    diagnostics.mark("gps", performance.now());
    scheduleRender();
  }
});

const orientation = createOrientationSensor(window, {
  state(key, message, code) {
    setState("orientation", key, message, code);
    setState("compass", key, message);
  },
  ready() {
    motionListeningSince = Date.now();
    setState("orientation", "unavailable");
    setState("compass", "unavailable");
  },
  sample(data) {
    const key = data.type === "deviceorientationabsolute" ? "absoluteOrientation" : "orientation";
    latestMotion[key] = data;
    const heading = compass.measure(data);
    latestHeading[key] = heading;
    diagnostics.sample(key, data, data.receivedAt, heading);
    const now = performance.now();
    const preferredPose = selectPose(data.receivedAt);
    const preferredHeading = selectHeading(data.receivedAt);
    if (data === preferredPose) {
      poseUpdatedAt = data.receivedAt;
      diagnostics.mark("orientation", now);
    }
    if (heading === preferredHeading && heading.angle !== null) diagnostics.mark("compass", now);
    if (preferredHeading) diagnostics.sample("compass", preferredHeading);
    scheduleRender();
  }
});

function fresh(sample, now) {
  return sample && now - sample.receivedAt <= POSE_MAX_AGE_MS;
}

function selectPose(now) {
  const samples = streamSources.map(key => latestMotion[key]).filter(sample => fresh(sample, now) && hasPose(sample));
  return samples.find(hasFullPose) ?? samples[0] ?? null;
}

function selectHeading(now) {
  const candidates = streamSources.map(key => latestHeading[key]).filter(sample => fresh(sample, now));
  return candidates.find(sample => sample.basis === "magnetic")
    ?? candidates.find(sample => sample.angle !== null)
    ?? candidates[0] ?? null;
}

function render() {
  const now = Date.now();
  const heading = selectHeading(now);
  const source = streamSources.find(key => latestHeading[key] === heading);
  const pose = heading?.angle != null && source ? latestMotion[source] : selectPose(now);
  const gpsIssues = position ? gpsWarnings(position, now) : [];
  if (position) setDerivedState("gps", gpsIssues.length || gpsProblem ? "degraded" : "active", gpsProblem);

  if (motionListeningSince !== null) {
    const expired = now - motionListeningSince > POSE_MAX_AGE_MS;
    if (pose) setDerivedState("orientation", hasFullPose(pose) ? "active" : "degraded", hasFullPose(pose) ? null : "姿勢の角度が一部欠けています。");
    else setDerivedState("orientation", "unavailable", expired ? "姿勢の更新がありません。端末をゆっくり傾けてください。" : null);
    if (heading?.angle != null) setDerivedState("compass", heading.warning ? "degraded" : "active", heading.warning);
    else setDerivedState("compass", "unavailable", expired ? heading?.warning ?? "方角の更新がありません。端末の向きを変えてください。" : null);
  }

  const compact=document.body.classList.contains("clean") || document.body.classList.contains("managing");
  if(!compact) for (const key of SENSOR_NAMES) {
    const element = byId(`status-${key}`);
    const state = states[key];
    if (element.dataset.state !== state.value) element.dataset.state = state.value;
    if (element.lastElementChild.textContent !== state.label) element.lastElementChild.textContent = state.label;
  }

  const cameraLive = ["active", "degraded"].includes(states.camera.value);
  if (scene.dataset.live !== String(cameraLive)) scene.dataset.live = String(cameraLive);
  write("camera-view", cameraLive ? "カメラ映像" : ({
    pending: "カメラの許可・起動を待っています",
    unavailable: "カメラ取得不可",
    error: "カメラエラー",
    idle: "カメラ停止中"
  })[states.camera.value]);
  ar.update({running,position,gpsProblem,pose,heading,rotation:screenRotation.angle,cameraLive,metadata:diagnostics.latest.camera});
  byId("start").disabled = running || !canStart;
  byId("stop").disabled = !running;

  if(!compact){
  write("accuracy-top", position && (gpsProblem || !position.timestamp || now-position.timestamp>=15000) ? "更新待ち" : precision(position?.accuracy, " m"));
  byId("accuracy-top").parentElement.dataset.state = states.gps.value;
  write("latitude", format(position?.latitude, 6, "°"));
  write("longitude", format(position?.longitude, 6, "°"));
  write("accuracy", precision(position?.accuracy, " m"));
  write("altitude", format(position?.altitude, 1, " m"));
  write("altitude-accuracy", precision(position?.altitudeAccuracy, " m"));
  write("speed", format(ar.speed.debug.valid ? ar.speed.debug.rawMps : null, 1, " m/s"));
  write("gps-time", availableTime(position?.timestamp));
  write("alpha", format(pose?.alpha, 1, "°"));
  write("beta", format(pose?.beta, 1, "°"));
  write("gamma", format(pose?.gamma, 1, "°"));
  write("orientation-time", availableTime(poseUpdatedAt));

  const screenAngle = screenRotation.angle;
  const screenLabel = screenRotation.type?.startsWith("landscape") ? "横" : screenRotation.type?.startsWith("portrait") ? "縦" : "";
  write("screen-turn", screenAngle === null ? unavailable : `${screenAngle}° ${screenLabel}`.trim());
  const angle = heading?.angle ?? null;
  strip.parentElement.dataset.unavailable = String(angle === null);
  strip.classList.toggle("no-heading", angle === null);
  strip.style.transform = angle === null ? "" : `translateX(${-angle * pixelsPerDegree}px)`;
  const displayedAngle = angle === null ? unavailable : `${normalizeDegrees(Math.round(angle * 10) / 10).toFixed(1)}°`;
  write("heading", displayedAngle);
  write("direction", angle === null ? "" : directionName(angle));
  write("heading-detail", angle === null ? unavailable : `${displayedAngle} ${directionName(angle)}`);
  write("compass-north", angle === null ? "北基準　取得不可" : heading.basis === "magnetic" ? "磁北基準" : "真北・磁北の別は不明");
  write("compass-accuracy", precision(heading?.accuracy, "°"));
  write("compass-source", headingSources[heading?.source] ?? unavailable);

  }
  const warnings = [...new Set([...SENSOR_NAMES.map(key => states[key].message), ...gpsIssues].filter(Boolean))];
  const joinedWarnings = warnings.join("\n");
  if (joinedWarnings !== visibleWarnings) {
    visibleWarnings = joinedWarnings;
    const list = byId("warnings");
    list.replaceChildren(...warnings.map(message => {
      const item = document.createElement("li");
      item.textContent = message;
      return item;
    }));
    list.hidden = warnings.length === 0;
  }
}

function setDerivedState(key, value, message = null) {
  states[key] = { value, label: stateLabels[value], message };
}

function renderDebug() {
  if (debugPanel.hidden) return;
  const rates = diagnostics.rates(performance.now(), running);
  for (const key of SENSOR_NAMES) write(`rate-${key}`, format(rates[key], 1, key === "camera" ? " fps" : " Hz"));
  const v=ar.speed.debug;
  write("speed-inspect",[
    "速度通知 · "+v.state+"　"+(v.source??"取得不可"),
    "直接 "+format(v.rawMps,3," m/s")+" · "+format(v.directKmh,3," km/h"),
    "座標推定 "+format(v.estimatedKmh,2," km/h")+"　表示用 "+format(v.filteredKmh,2," km/h"),
    "判定 "+format(v.decisionKmh,3," km/h")+"　開始 >"+v.limit+" / 解除 ≤"+v.release,
    "測位 "+availableTime(v.timestamp)+"　経過 "+format(v.ageMs,0," ms")+"　"+format(v.hz,1," Hz"),
    "水平精度 "+precision(v.accuracy," m")+"　音声 "+v.audio.context+(v.audio.playing?" 再生中":""),
    v.reason??""
  ].join("\n"));
  write("raw", JSON.stringify(ar.sim ? {speed:ar.speed.debug,ar:ar.debug} : {...diagnostics.latest,speed:ar.speed.debug,ar:ar.debug}, null, 2));
  const points = diagnostics.history.gps;
  const sample = points.at(-1);
  const prev = points.at(-2);
  const filtered = ar.debug.filtered;
  const gpsDetail = byId("gps-inspect");
  gpsDetail.hidden = ar.sim || !sample;
  if(!gpsDetail.hidden){
    const interval = prev?.timestamp!=null && sample.timestamp!=null ? sample.timestamp-prev.timestamp : null;
    const age = sample.timestamp==null ? null : (Date.now()-sample.timestamp)/1000;
    write("gps-inspect",[
      "端末報告 "+(sample.accuracy??"不明")+" m（丸め前）",
      "測位 "+availableTime(sample.timestamp)+"　受信 "+availableTime(sample.receivedAt),
      "経過 "+format(age,1," 秒")+"　前回との差 "+format(interval,0," ms"),
      "生座標 "+[sample.latitude,sample.longitude].join(", "),
      "補正後 "+(filtered && filtered.timestamp===sample.timestamp && running ?
        [filtered.latitude,filtered.longitude].join(", ") : "利用不可"),
      "補正後の精度は未推定",
      "表示 "+([ar.debug.displayMode].flat().join(" / ") || ar.debug.reason || "待機中"),
      ...(ar.debug.targets??[]).slice(0,8).map(t=>t.sign.name+" "+t.distance.toFixed(1)+" m · "+t.display+" "+t.reasons.join(" / "))
    ].join("\n"));
  }
  const chartPoint = points[points.length - 1] ?? null;
  if (displayedChartPoint !== chartPoint || !byId("gps-chart").dataset.ready) {
    displayedChartPoint = chartPoint;
    byId("gps-chart").dataset.ready = "true";
    const valid = drawAccuracy(byId("gps-chart"), points);
    const last = valid[valid.length - 1];
    write("chart-description", last ? `${valid.length} 件の測位。最新の水平位置精度 ${precision(last.accuracy, " m")}（${availableTime(last.timestamp)}）。` : "GPS 精度データはまだありません。");
  }
  const errors = diagnostics.errors.map(error => `${availableTime(error.time)} ${sensorLabels[error.sensor]} [${error.code}] ${error.message}${error.count > 1 ? `（${error.count} 回）` : ""}`);
  const errorText = errors.join("\n");
  if (errorText !== displayedErrors) {
    displayedErrors = errorText;
    byId("errors").replaceChildren(...(errors.length ? errors : ["エラーなし"]).map(message => {
      const item = document.createElement("li");
      item.textContent = message;
      return item;
    }));
  }
}

function updateScreen() {
  screenRotation = readScreenRotation(window);
  if (running) diagnostics.sample("screen", screenRotation);
  scheduleRender();
}

function start() {
  if (running || !canStart) return;
  ar.exit();
  ar.speed.setMode("live");
  running = true;
  diagnostics.start(Date.now(), performance.now());
  updateScreen();
  byId("export-result").hidden = true;
  renderDebug();
  // Keep each permission call in this click handler. In particular, never await
  // the camera or geolocation prompt before requesting DeviceOrientation access.
  orientation.start();
  camera.start();
  gps.start();
  let lastDebugRefresh = 0;
  refreshTimer = setInterval(() => {
    scheduleRender();
    const now = performance.now();
    if (now - lastDebugRefresh >= 450) {
      lastDebugRefresh = now;
      renderDebug();
    }
  }, 250);
  render();
}

function stop() {
  if(ar.sim && document.visibilityState==="hidden") ar.exit();
  ar.speed.setMode("idle");
  if (!running) return;
  running = false;
  clearInterval(refreshTimer);
  refreshTimer = null;
  camera.stop();
  gps.stop();
  orientation.stop();
  compass.reset();
  position = null;
  gpsProblem = null;
  motionListeningSince = null;
  poseUpdatedAt = null;
  for (const key of streamSources) {
    delete latestMotion[key];
    delete latestHeading[key];
  }
  for (const key of SENSOR_NAMES) setDerivedState(key, "idle");
  render();
  renderDebug();
}

function toggleDebug(open) {
  debugPanel.hidden = !open;
  debugToggle.setAttribute("aria-expanded", String(open));
  if (open) {
    renderDebug();
    byId("debug-title").focus();
  } else debugToggle.focus();
}

byId("start").addEventListener("click", start);
byId("stop").addEventListener("click", stop);
debugToggle.addEventListener("click", () => toggleDebug(debugPanel.hidden));
byId("debug-close").addEventListener("click", () => toggleDebug(false));
byId("export").addEventListener("click", () => {
  const result = byId("export-result");
  result.hidden = false;
  try {
    saveJson(ar.sim ? {appVersion:VERSION,exportedAt:new Date().toISOString(),speed:ar.speed.debug,ar:ar.debug} : {...diagnostics.export(VERSION, running, states),speed:ar.speed.debug,ar:ar.debug});
    result.textContent = "ダウンロードを要求しました。Safari のダウンロード一覧で確認してください。";
  } catch {
    result.textContent = "JSON を保存できませんでした。";
  }
});
window.screen?.orientation?.addEventListener("change", updateScreen);
window.addEventListener("orientationchange", updateScreen);
window.addEventListener("pagehide", ()=>{ar.exit();stop();});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") stop();
});

for (const key of SENSOR_NAMES) setDerivedState(key, "idle");
if (!canStart) {
  const message = window.top !== window ? "リンクを Safari の新しいタブで直接開いてください。" : "センサーを使うには HTTPS で開いてください。";
  for (const key of SENSOR_NAMES) setDerivedState(key, "unavailable", message);
}
debugToggle.disabled = false;
window.addEventListener("hudchange",render);
setInterval(()=>{if(ar.sim && !debugPanel.hidden)renderDebug();},500);
render();
