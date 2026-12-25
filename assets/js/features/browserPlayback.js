export function createBrowserPlayback({ audio = new Audio(), onPlayingChange, onPositionChange, onEnded, onError }) {
  let currentAudio = audio;
  let directAudio;
  let meterContext;
  let samplePeaks;
  let objectUrl = "";
  let playIntent = 0;

  function releaseObjectUrl() {
    if (!objectUrl) return;
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }

  function setSource(source) {
    playIntent += 1;
    const nextObjectUrl = source.kind === "file" ? URL.createObjectURL(source.value) : "";
    try {
      currentAudio.pause();
      if (!nextObjectUrl && typeof globalThis.AudioContext === "function") audio.crossOrigin = "anonymous";
      audio.src = nextObjectUrl || source.value;
      if (currentAudio !== audio) {
        currentAudio.removeAttribute("src");
        currentAudio.load();
        currentAudio = audio;
      }
    } catch (error) {
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
      throw error;
    }
    releaseObjectUrl();
    objectUrl = nextObjectUrl;
  }

  function clear() {
    playIntent += 1;
    currentAudio.pause();
    currentAudio.removeAttribute("src");
    currentAudio.load();
    releaseObjectUrl();
  }

  function setPlaying(playing) {
    const intent = ++playIntent;
    if (!playing) currentAudio.pause();
    else if (currentAudio.src) {
      if (currentAudio === audio && samplePeaks && meterContext.state !== "running") {
        void meterContext.resume().catch(() => {});
      }
      const element = currentAudio;
      const started = element.play();
      if (element === audio && !objectUrl && element.crossOrigin === "anonymous") {
        return started?.catch((error) => {
          if (intent !== playIntent) return;
          if (error.name !== "NotSupportedError" && !element.error) throw error;
          // A stream that rejects the CORS request can still play natively.
          if (!directAudio) {
            directAudio = new Audio();
            bindAudioEvents(directAudio);
          }
          const { currentTime, playbackRate, src } = element;
          directAudio.src = src;
          if (currentTime > 0) directAudio.currentTime = currentTime;
          directAudio.playbackRate = playbackRate;
          currentAudio = directAudio;
          element.removeAttribute("src");
          element.load();
          return directAudio.play();
        });
      }
      return started;
    }
  }

  function bindAudioEvents(element) {
    function bind(event, callback) {
      if (!callback) return;
      element.addEventListener(event, () => {
        if (element === currentAudio) callback();
      });
    }
    if (onPlayingChange) {
      bind("play", () => onPlayingChange(true));
      bind("pause", () => onPlayingChange(false));
    }
    bind("ended", onEnded);
    if (onError) bind("error", () => onError(element.error));
    for (const event of ["timeupdate", "durationchange", "loadedmetadata", "ratechange"]) bind(event, onPositionChange);
  }
  bindAudioEvents(audio);

  function canMeter() {
    return !!currentAudio.src && typeof globalThis.AudioContext === "function";
  }

  function hasMeterSignal() {
    return canMeter() && currentAudio === audio;
  }

  async function startMeter() {
    if (!hasMeterSignal()) return false;
    try {
      meterContext ??= new AudioContext();
      if (meterContext.state !== "running") await meterContext.resume();
      if (!hasMeterSignal() || meterContext.state !== "running") return false;
      if (!samplePeaks) {
        const split = meterContext.createChannelSplitter(2);
        const channels = Array.from({ length: 2 }, (_, index) => {
          const analyser = meterContext.createAnalyser();
          analyser.fftSize = 1024;
          split.connect(analyser, index);
          return analyser;
        });
        const buffer = new Float32Array(channels[0].fftSize);
        // Attaching reroutes the media element. Install the output connection immediately.
        const node = meterContext.createMediaElementSource(audio);
        node.connect(meterContext.destination);
        node.connect(split);
        samplePeaks = (peaks) => {
          for (let index = 0; index < channels.length; index += 1) {
            channels[index].getFloatTimeDomainData(buffer);
            let peak = 0;
            for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
            peaks[index] = peak;
          }
        };
      }
      return true;
    } catch (error) {
      console.warn("Could not start the stereo meter:", error);
      return false;
    }
  }

  return Object.freeze({
    setSource,
    clear,
    setPlaying,
    startMeter,
    readPeaks(peaks) {
      if (currentAudio === audio && samplePeaks && meterContext.state === "running" &&
          !currentAudio.paused && !currentAudio.ended) {
        samplePeaks(peaks);
      } else {
        peaks.fill(0);
      }
    },
    toggle() { return setPlaying(currentAudio.paused); },
    seek(seconds) { currentAudio.currentTime = seconds; },
    get canMeter() { return canMeter(); },
    get hasMeterSignal() { return hasMeterSignal(); },
    get playing() { return !currentAudio.paused && !currentAudio.ended; },
    get position() {
      const { currentTime, duration, playbackRate } = currentAudio;
      return { currentTime, duration, playbackRate };
    },
  });
}
