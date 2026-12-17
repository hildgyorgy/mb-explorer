export function createBrowserPlayback({ audio = new Audio(), onPlayingChange, onPositionChange, onEnded }) {
  let currentAudio = audio;
  let directAudio = audio;
  let meterAudio;
  let meterContext;
  let samplePeaks;
  let objectUrl = "";

  function releaseObjectUrl() {
    if (!objectUrl) return;
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }

  function setSource(source) {
    const nextObjectUrl = source.kind === "file" ? URL.createObjectURL(source.value) : "";
    try {
      // Streams without an audio CORS grant must stay on the native output path.
      if (!nextObjectUrl && directAudio === meterAudio) {
        directAudio = new Audio();
        bindAudioEvents(directAudio);
      }
      const nextAudio = nextObjectUrl && meterAudio ? meterAudio : directAudio;
      currentAudio.pause();
      nextAudio.src = nextObjectUrl || source.value;
      if (nextAudio !== currentAudio) {
        currentAudio.removeAttribute("src");
        currentAudio.load();
        currentAudio = nextAudio;
      }
    } catch (error) {
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
      throw error;
    }
    releaseObjectUrl();
    objectUrl = nextObjectUrl;
  }

  function clear() {
    currentAudio.pause();
    currentAudio.removeAttribute("src");
    currentAudio.load();
    releaseObjectUrl();
  }

  function setPlaying(playing) {
    if (!playing) currentAudio.pause();
    else if (currentAudio.src) {
      if (currentAudio === meterAudio && meterContext.state !== "running") {
        void meterContext.resume().catch(() => {});
      }
      return currentAudio.play();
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
    for (const event of ["timeupdate", "durationchange", "loadedmetadata", "ratechange"]) bind(event, onPositionChange);
  }
  bindAudioEvents(audio);

  function canMeter() {
    return !!objectUrl && typeof globalThis.AudioContext === "function";
  }

  async function startMeter() {
    if (!canMeter()) return false;
    try {
      meterContext ??= new AudioContext();
      if (meterContext.state !== "running") await meterContext.resume();
      if (!canMeter() || meterContext.state !== "running") return false;
      if (!meterAudio) {
        const split = meterContext.createChannelSplitter(2);
        const channels = Array.from({ length: 2 }, (_, index) => {
          const analyser = meterContext.createAnalyser();
          analyser.fftSize = 1024;
          split.connect(analyser, index);
          return analyser;
        });
        const buffer = new Float32Array(channels[0].fftSize);
        // Attaching reroutes the media element. Install the output connection immediately.
        const node = meterContext.createMediaElementSource(currentAudio);
        node.connect(meterContext.destination);
        node.connect(split);
        meterAudio = currentAudio;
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
      if (currentAudio === meterAudio && meterContext.state === "running" &&
          !currentAudio.paused && !currentAudio.ended) {
        samplePeaks(peaks);
      } else {
        peaks.fill(0);
      }
    },
    toggle() { return setPlaying(currentAudio.paused); },
    seek(seconds) { currentAudio.currentTime = seconds; },
    get canMeter() { return canMeter(); },
    get playing() { return !currentAudio.paused && !currentAudio.ended; },
    get position() {
      const { currentTime, duration, playbackRate } = currentAudio;
      return { currentTime, duration, playbackRate };
    },
  });
}
