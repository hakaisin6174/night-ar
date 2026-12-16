import { finite } from "./location.js";

function release(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export function createCamera(video, mediaDevices, updates) {
  let stream = null;
  let generation = 0;
  let cleanup = () => {};

  function stop() {
    generation++;
    cleanup();
    cleanup = () => {};
    release(stream);
    stream = null;
    video.pause();
    video.srcObject = null;
  }

  async function start() {
    stop();
    if (!mediaDevices?.getUserMedia) {
      updates.state("unavailable", "カメラを利用できないブラウザーです。", "API_UNAVAILABLE");
      return;
    }
    const current = generation;
    updates.state("pending");
    let stage = "open";
    try {
      const opened = await mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
      if (current !== generation) {
        release(opened);
        return;
      }
      stream = opened;
      const track = opened.getVideoTracks()[0];
      if (!track || track.readyState === "ended") {
        stop();
        updates.state("unavailable", "使用できる映像トラックがありません。", "NO_VIDEO_TRACK");
        return;
      }
      const settings = track.getSettings?.() ?? {};
      const rear = settings.facingMode === "environment";
      const facingMode = typeof settings.facingMode === "string" ? settings.facingMode : null;
      let frameRequest = null;
      let playTimer = null;
      let playing = false;
      const hasFrameCallback = typeof video.requestVideoFrameCallback === "function";
      const sample = () => updates.sample({
        facingMode,
        width: video.videoWidth || finite(settings.width),
        height: video.videoHeight || finite(settings.height),
        trackFrameRate: finite(settings.frameRate),
        frameCallback: hasFrameCallback
      });
      const report = () => {
        if (!playing) return;
        if (track.muted) updates.state("unavailable", "カメラ映像が一時的に中断されています。");
        else if (facingMode && !rear) updates.state("degraded", "背面カメラを選択できませんでした。使用中のレンズを確認してください。");
        else updates.state("active");
      };
      const ended = () => {
        stop();
        updates.state("error", "カメラが切断されました。", "TRACK_ENDED");
      };
      const frame = (time) => {
        if (current !== generation) return;
        if (!track.muted) updates.frame(time);
        frameRequest = video.requestVideoFrameCallback(frame);
      };
      track.addEventListener("ended", ended);
      track.addEventListener("mute", report);
      track.addEventListener("unmute", report);
      video.addEventListener("resize", sample);
      cleanup = () => {
        clearTimeout(playTimer);
        track.removeEventListener("ended", ended);
        track.removeEventListener("mute", report);
        track.removeEventListener("unmute", report);
        video.removeEventListener("resize", sample);
        if (frameRequest !== null) video.cancelVideoFrameCallback?.(frameRequest);
      };

      stage = "play";
      video.muted = true;
      video.playsInline = true;
      video.srcObject = opened;
      playTimer = setTimeout(() => {
        if (current !== generation) return;
        stop();
        updates.state("error", "カメラの映像を再生できませんでした。", "PLAY_TIMEOUT");
      }, 10_000);
      await video.play();
      if (current !== generation) return;
      clearTimeout(playTimer);
      playing = true;
      sample();
      report();
      if (hasFrameCallback) frameRequest = video.requestVideoFrameCallback(frame);
    } catch (error) {
      if (current !== generation) return;
      stop();
      const messages = {
        NotAllowedError: "カメラが拒否されました。Safari のサイト設定を確認してください。",
        NotFoundError: "使用できるカメラが見つかりません。",
        NotReadableError: "カメラを読み取れません。他のアプリのカメラ使用を終了してください。",
        OverconstrainedError: "カメラが要求された設定に対応していません。",
        SecurityError: "ブラウザーの設定によりカメラを利用できません。"
      };
      const message = stage === "play" ? "カメラを開きましたが映像を再生できませんでした。" : messages[error.name] ?? "カメラを開始できませんでした。";
      updates.state(stage === "open" && error.name === "NotFoundError" ? "unavailable" : "error", message, error.name);
    }
  }

  return { start, stop };
}
