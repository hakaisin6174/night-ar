export const GPS_ACCURACY_LIMIT_M = 20;
export const GPS_MAX_AGE_MS = 15_000;
const options = { enableHighAccuracy: true, maximumAge: 0, timeout: 12_000 };

export function finite(value) {
  return Number.isFinite(value) ? value : null;
}

export function readPosition({ coords, timestamp }) {
  return {
    timestamp: finite(timestamp),
    latitude: finite(coords.latitude),
    longitude: finite(coords.longitude),
    accuracy: finite(coords.accuracy),
    altitude: finite(coords.altitude),
    altitudeAccuracy: finite(coords.altitudeAccuracy),
    speed: finite(coords.speed),
    invalidSpeed: coords.speed!=null && !Number.isFinite(coords.speed),
    heading: finite(coords.heading)
  };
}

export function gpsWarnings(position, now) {
  const warnings = [];
  if (position.latitude === null || position.longitude === null) warnings.push("GPS の座標が不完全です。");
  if (position.accuracy === null) warnings.push("GPS の水平位置精度を取得できません。");
  else if (position.accuracy > GPS_ACCURACY_LIMIT_M) warnings.push("GPS の水平位置精度が ±20 m を超えています。");
  if (position.timestamp === null) warnings.push("GPS の測位時刻を取得できません。");
  else if (now - position.timestamp >= GPS_MAX_AGE_MS) warnings.push("GPS の測位から15秒以上経過しています。");
  return warnings;
}

export function createLocationSensor(geolocation, updates) {
  let generation = 0;
  let watchId = null;

  function stop() {
    generation++;
    if (watchId !== null) geolocation.clearWatch(watchId);
    watchId = null;
  }

  function start() {
    stop();
    if (!geolocation?.watchPosition) {
      updates.state("unavailable", "GPS を利用できないブラウザーです。", "API_UNAVAILABLE");
      return;
    }
    const current = generation;
    updates.state("pending");
    try {
      watchId = geolocation.watchPosition((position) => {
        if (current === generation) updates.sample(readPosition(position));
      }, (error) => {
        if (current !== generation) return;
        if (error.code === 1) {
          stop();
          updates.state("error", "位置情報が拒否されました。Safari のサイト設定を確認してください。", "PERMISSION_DENIED");
        } else if (error.code === 3) {
          updates.state("unavailable", "GPS の取得が時間切れになりました。測位を継続します。", "TIMEOUT", true);
        } else {
          updates.state("unavailable", "現在地を取得できません。位置情報サービスを確認してください。", "POSITION_UNAVAILABLE", true);
        }
      }, options);
    } catch (error) {
      stop();
      updates.state("error", "GPS を開始できませんでした。", error.name);
    }
  }

  return { start, stop };
}
