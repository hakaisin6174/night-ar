import { finite } from "./location.js";

export const POSE_MAX_AGE_MS = 5_000;

export function normalizeDegrees(value) {
  return ((value % 360) + 360) % 360;
}

export function readOrientation(event, receivedAt = Date.now()) {
  return {
    receivedAt,
    eventTimeStamp: finite(event.timeStamp),
    type: event.type,
    alpha: finite(event.alpha),
    beta: finite(event.beta),
    gamma: finite(event.gamma),
    absolute: event.absolute === true,
    webkitCompassHeading: finite(event.webkitCompassHeading),
    webkitCompassAccuracy: finite(event.webkitCompassAccuracy)
  };
}

export function readScreenRotation(host) {
  const orientation = host.screen?.orientation;
  if (Number.isFinite(orientation?.angle)) {
    return { angle: normalizeDegrees(orientation.angle), type: orientation.type ?? null, source: "screen.orientation" };
  }
  if (Number.isFinite(host.orientation)) {
    return { angle: normalizeDegrees(host.orientation), type: null, source: "window.orientation" };
  }
  return { angle: null, type: null, source: null };
}

export function hasPose(sample) {
  return [sample.alpha, sample.beta, sample.gamma].some(Number.isFinite);
}

export function hasFullPose(sample) {
  return [sample.alpha, sample.beta, sample.gamma].every(Number.isFinite);
}

// Columns of Rz(alpha) Rx(beta) Ry(gamma), expressed in the event's reference frame.
export function deviceAxes(sample) {
  if (!hasFullPose(sample)) return null;
  const [a, b, g] = [sample.alpha, sample.beta, sample.gamma].map(angle => angle * Math.PI / 180);
  const [ca, cb, cg] = [Math.cos(a), Math.cos(b), Math.cos(g)];
  const [sa, sb, sg] = [Math.sin(a), Math.sin(b), Math.sin(g)];
  return {
    right: [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg],
    top: [-sa * cb, ca * cb, sb],
    back: [-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg, -cb * cg]
  };
}

export function createOrientationSensor(host, updates) {
  const eventTypes = ["deviceorientation", "deviceorientationabsolute"];
  let generation = 0;
  const onOrientation = event => updates.sample(readOrientation(event));

  function stop() {
    generation++;
    for (const name of eventTypes) host.removeEventListener(name, onOrientation);
  }

  async function start() {
    stop();
    const api = host.DeviceOrientationEvent;
    if (!api) {
      updates.state("unavailable", "姿勢センサー API が利用できません。", "API_UNAVAILABLE");
      return;
    }
    const current = generation;
    updates.state("pending");
    try {
      // Called synchronously on the button's click, before the first await.
      const permission = typeof api.requestPermission === "function" ? await api.requestPermission() : "granted";
      if (current !== generation) return;
      if (permission !== "granted") {
        updates.state("error", "方角・姿勢の許可が拒否されました。Safari のサイト設定を確認してください。", "PERMISSION_DENIED");
        return;
      }
      for (const name of eventTypes) host.addEventListener(name, onOrientation);
      updates.ready();
    } catch (error) {
      if (current !== generation) return;
      stop();
      updates.state("error", "方角・姿勢の許可を要求できませんでした。開始ボタンからやり直してください。", error.name);
    }
  }

  return { start, stop };
}
