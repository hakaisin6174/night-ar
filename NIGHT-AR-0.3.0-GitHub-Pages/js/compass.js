import { deviceAxes, normalizeDegrees } from "./orientation.js";

export const COMPASS_ACCURACY_LIMIT_DEG = 25;
export const ALIGNMENT_MAX_AGE_MS = 30_000;
export const DIRECTIONS = ["北", "北東", "東", "南東", "南", "南西", "西", "北西"];
export const SHORT_DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

export function directionName(angle) {
  return DIRECTIONS[Math.round(normalizeDegrees(angle) / 45) % DIRECTIONS.length];
}

function horizontalLength([x, y]) {
  return Math.hypot(x, y);
}

function azimuth([east, north]) {
  return normalizeDegrees(Math.atan2(east, north) * 180 / Math.PI);
}

export function createCompass() {
  let alignment = null;

  function measure(sample) {
    const { absolute, receivedAt, webkitCompassHeading, webkitCompassAccuracy } = sample;
    const axes = deviceAxes(sample);
    const validHeading = webkitCompassHeading !== null && webkitCompassHeading >= 0 && webkitCompassHeading <= 360;
    const invalidAccuracy = webkitCompassAccuracy !== null && webkitCompassAccuracy < 0;
    const accuracy = webkitCompassAccuracy !== null && webkitCompassAccuracy >= 0 ? webkitCompassAccuracy : null;
    const magnetic = validHeading && !invalidAccuracy;
    const base = {
      receivedAt,
      angle: null,
      basis: null,
      source: null,
      accuracy: magnetic ? accuracy : null,
      alignmentAgeMs: null,
      warning: null
    };

    if (invalidAccuracy || (webkitCompassHeading !== null && !validHeading)) alignment = null;
    if (!axes) return { ...base, warning: "背面カメラの方角を計算するための姿勢が不足しています。" };

    const canAlign = horizontalLength(axes.top) >= .12;
    if (magnetic && canAlign) {
      alignment = {
        offset: normalizeDegrees(webkitCompassHeading - azimuth(axes.top)),
        time: receivedAt,
        accuracy
      };
    }

    if (horizontalLength(axes.back) < .20) {
      return { ...base, warning: "カメラが真上・真下に近いため、水平の方角を取得できません。カメラを前方に向けてください。" };
    }

    if (magnetic && alignment && receivedAt - alignment.time <= ALIGNMENT_MAX_AGE_MS) {
      const age = receivedAt - alignment.time;
      const measuredAccuracy = alignment.accuracy === null || accuracy === null ? null : Math.max(alignment.accuracy, accuracy);
      return {
        ...base,
        angle: normalizeDegrees(azimuth(axes.back) + alignment.offset),
        basis: "magnetic",
        source: canAlign ? "webkit-top" : "webkit-aligned",
        accuracy: measuredAccuracy,
        alignmentAgeMs: age,
        warning: measuredAccuracy > COMPASS_ACCURACY_LIMIT_DEG ? "コンパスの精度が ±25° を超えています。" : null
      };
    }

    if (absolute) {
      return { ...base, angle: azimuth(axes.back), basis: "unknown", source: "absolute", accuracy: null };
    }

    if (magnetic) return { ...base, warning: "磁北との対応を取得するため、端末を前後に少し傾けてください。" };
    if (invalidAccuracy || (webkitCompassHeading !== null && !validHeading)) {
      return { ...base, warning: "iPhone のコンパス値が無効です。磁気を帯びた物から離れて再度お試しください。" };
    }
    return { ...base, warning: "北を基準にしたコンパス情報を取得できません。" };
  }

  return { measure, reset() { alignment = null; } };
}
