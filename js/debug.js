export const SENSOR_NAMES = ["camera", "gps", "compass", "orientation"];
const RATE_WINDOW_MS = 5_000;

function appendWithinLimit(entries, item, limit) {
  if (entries.length >= limit) entries.shift();
  entries.push(item);
}

export function createDiagnostics() {
  const latest = { camera: null, gps: null, orientation: null, absoluteOrientation: null, compass: null, screen: null };
  const history = { gps: [], orientation: [] };
  const errors = [];
  const counters = Object.fromEntries(SENSOR_NAMES.map(key => [key, []]));
  let startedAt = null;
  let sessionTime = null;
  let lastOrientationSample = -Infinity;

  function start(epoch, monotonic) {
    startedAt = epoch;
    sessionTime = monotonic;
    lastOrientationSample = -Infinity;
    for (const key of Object.keys(latest)) latest[key] = null;
    for (const entries of [...Object.values(history), ...Object.values(counters), errors]) entries.length = 0;
  }

  function mark(sensor, now) {
    appendWithinLimit(counters[sensor], now, 2_048);
  }

  function rates(now, running) {
    return Object.fromEntries(SENSOR_NAMES.map(key => {
      const windowMs = Math.min(RATE_WINDOW_MS, now - sessionTime);
      if (!running || sessionTime === null || windowMs < 1_000 || (key === "camera" && !latest.camera?.frameCallback)) return [key, null];
      return [key, counters[key].filter(time => time > now - RATE_WINDOW_MS).length * 1_000 / windowMs];
    }));
  }

  function sample(key, data, receivedAt = Date.now(), derived = null) {
    latest[key] = data;
    if (key === "gps") appendWithinLimit(history.gps, { ...data, receivedAt }, 120);
    if ((key === "orientation" || key === "absoluteOrientation") && receivedAt - lastOrientationSample >= 250) {
      lastOrientationSample = receivedAt;
      appendWithinLimit(history.orientation, { ...data, cameraHeading: derived }, 240);
    }
  }

  function log(sensor, code, message, time = Date.now()) {
    const last = errors[errors.length - 1];
    if (last?.sensor === sensor && last.code === code && last.message === message && time - last.lastSeenAt < 5_000) {
      last.count++;
      last.lastSeenAt = time;
      return;
    }
    appendWithinLimit(errors, { sensor, code, message, time, lastSeenAt: time, count: 1 }, 50);
  }

  return {
    latest, history, errors, start, mark, rates, sample, log,
    export(version, running, states) {
      return {
        schemaVersion: 1,
        appVersion: version,
        exportedAt: new Date().toISOString(),
        sessionStartedAt: startedAt === null ? null : new Date(startedAt).toISOString(),
        running,
        states,
        updatesPerSecond: rates(performance.now(), running),
        latest,
        history,
        errors
      };
    }
  };
}

export function drawAccuracy(canvas, samples) {
  const context = canvas.getContext("2d");
  const points = samples.filter(point => Number.isFinite(point.accuracy));
  if (!context) return points;
  const { width, height } = canvas;
  const left = 58;
  const right = width - 14;
  const top = 14;
  const bottom = height - 25;
  const upper = Math.max(20, ...points.map(p => p.accuracy));
  context.clearRect(0, 0, width, height);
  context.font = "16px monospace";
  [0, upper / 2, upper].forEach((meters, index) => {
    const y = bottom - (bottom - top) * index / 2;
    context.fillStyle = "#a1b4be";
    context.fillText(`${Math.round(meters)}m`, 6, y + 5, left - 12);
    context.fillStyle = "#354550";
    context.fillRect(left, y, right - left, 1);
  });
  if (points.length === 0) return points;

  const first = points[0].receivedAt;
  const latest = points[points.length - 1].receivedAt;
  const duration = Math.max(1, latest - first);
  const xy = point => [
    points.length === 1 || first === latest ? right : left + (right - left) * (point.receivedAt - first) / duration,
    bottom - (bottom - top) * point.accuracy / upper
  ];
  context.beginPath();
  points.forEach((point, index) => {
    const [x, y] = xy(point);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.lineWidth = 3;
  context.strokeStyle = "#8ce3e5";
  context.stroke();
  const [x, y] = xy(points[points.length - 1]);
  context.beginPath();
  context.arc(x, y, 4, 0, Math.PI * 2);
  context.fillStyle = "#8ce3e5";
  context.fill();
  context.fillStyle = "#a1b4be";
  context.fillText("最新", right - 34, height - 5);
  return points;
}

export function saveJson(data, doc = document) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = `night-ar-sensors-${data.exportedAt.replace(/[:.]/g, "-")}.json`;
  doc.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
