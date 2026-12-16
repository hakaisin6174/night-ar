import { deviceAxes, normalizeDegrees } from "./orientation.js";

const rad = Math.PI / 180;
export const delta = (to, from) => normalizeDegrees(to - from + 180) - 180;
export function validPoint(p) {
  return !!p && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}

export function locate(phone, sign, cameraHeight = 1.5) {
  if (!validPoint(phone) || !validPoint(sign)) throw new RangeError("座標が範囲外です");
  const a = phone.latitude * rad;
  const b = sign.latitude * rad;
  const lon = delta(sign.longitude, phone.longitude) * rad;
  const h = Math.sin((b-a)/2)**2 + Math.cos(a)*Math.cos(b)*Math.sin(lon/2)**2;
  const distance = 12742000 * Math.asin(Math.sqrt(Math.min(1,h)));
  const bearing = Math.atan2(Math.sin(lon)*Math.cos(b),
    Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(lon));
  const known = Number.isFinite(phone.altitude) && Number.isFinite(sign.altitude);
  const height = known ? sign.altitude - phone.altitude : null;
  const up = height ?? (sign.heightAboveGround == null ? 0 : sign.heightAboveGround - cameraHeight);
  return { distance, bearing: normalizeDegrees(bearing/rad), height,
    enu: [distance*Math.sin(bearing), distance*Math.cos(bearing), up] };
}

// Express the back axis and screen right axis as yaw, elevation and optical roll.
export function livePose(sample, heading, rotation) {
  const axes = deviceAxes(sample);
  if (!axes || !Number.isFinite(heading?.angle) || !Number.isFinite(rotation)) return null;
  const roll = Math.atan2(axes.right[2], axes.top[2])/rad - rotation;
  return { yaw: heading.angle, pitch: Math.asin(axes.back[2])/rad, roll: normalizeDegrees(roll) };
}

export function cameraSpace([east,north,up], pose) {
  const y = pose.yaw*rad, p = pose.pitch*rad, r = pose.roll*rad;
  const right = east*Math.cos(y) - north*Math.sin(y);
  const forward = east*Math.sin(y) + north*Math.cos(y);
  const vertical = up*Math.cos(p) - forward*Math.sin(p);
  return [right*Math.cos(r)+vertical*Math.sin(r), vertical*Math.cos(r)-right*Math.sin(r),
    forward*Math.cos(p)+up*Math.sin(p)];
}

export function lens(width,height,vw,vh,settings) {
  const scale = Math.max(width/vw,height/vh);
  const [hfov,vfov] = vw > vh ? [settings.vertical,settings.horizontal] : [settings.horizontal,settings.vertical];
  const fx = vw*scale/(2*Math.tan(hfov*rad/2));
  const fy = vh*scale/(2*Math.tan(vfov*rad/2));
  return { width,height,fx,fy,hfov,vfov,visibleHorizontal:2*Math.atan(width/(2*fx))/rad,
    visibleVertical:2*Math.atan(height/(2*fy))/rad };
}

export function project([x,y,z], view) {
  if (z <= 1e-6 || ![x,y,z,view.fx,view.fy].every(Number.isFinite)) return null;
  const px = view.width/2 + view.fx*x/z;
  const py = view.height/2 - view.fy*y/z;
  return { x:px,y:py,inside:px>=0 && py>=0 && px<=view.width && py<=view.height };
}

export function smooth(previous, input, strength, dt) {
  if (!previous || !strength || dt > 2000) return {...input};
  const result = {...input};
  for (const key of ["yaw","roll","pitch","latitude","longitude"]) {
    const angular = ["yaw","roll","longitude"].includes(key);
    const change = angular ? delta(input[key],previous[key]) : input[key]-previous[key];
    const tau = strength * (["latitude","longitude"].includes(key) ? 450 : 105);
    const weight = 1-Math.exp(-Math.max(1,dt)/tau);
    result[key] = previous[key]+change*weight;
    if (key==="longitude") result[key]=delta(result[key],0);
    if (key==="yaw" || key==="roll") result[key]=normalizeDegrees(result[key]);
  }
  return result;
}

export function blocked(p, now, settings) {
  if (!validPoint(p) || !Number.isFinite(p.accuracy) || p.accuracy<0) return "GPS取得不可";
  if (!Number.isFinite(p.timestamp) || now-p.timestamp>=15000 || p.timestamp>now+1000) return "GPSの更新待ち";
  if (p.accuracy>settings.cutoff) return "GPS精度不足";
  if (![p.yaw,p.pitch,p.roll,p.poseTime].every(Number.isFinite) || now-p.poseTime>5000 || p.poseTime>now+1000) return "方角・姿勢の更新待ち";
  if (p.compassAccuracy>60 || p.compassAccuracy<0) return "コンパス精度不足";
  return null;
}

export function assess(p, sign, location, settings) {
  const uncertainty = Math.hypot(p.accuracy,sign.positionAccuracy ?? 0);
  const error = Math.atan2(uncertainty,location.distance)/rad + (p.compassAccuracy ?? 0);
  const coarse = p.accuracy>settings.coarse || error>30 || location.distance<=uncertainty;
  return {error, coarse, caution:p.accuracy>settings.warn || error>20 ||
    sign.positionAccuracy===null || p.compassAccuracy===null};
}
