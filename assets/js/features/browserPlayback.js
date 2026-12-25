export function createBrowserPlayback({ audio = new Audio(), onPlayingChange, onPositionChange, onEnded, onError }) {
  let currentAudio = audio;
  let directAudio;
  let meterContext;
  let samplePeaks;
  let sampleSpectrum;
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
        const peakChannels = Array.from({ length: 2 }, (_, index) => {
          const analyser = meterContext.createAnalyser();
          analyser.fftSize = 1024;
          split.connect(analyser, index);
          return analyser;
        });
        const spectrumChannels = Array.from({ length: 2 }, (_, index) => {
          const analyser = meterContext.createAnalyser();
          // A longer window gives the low bass enough frequency resolution to avoid
          // drawing several logarithmic bars from the same FFT bin.
          analyser.fftSize = 8192;
          split.connect(analyser, index);
          return analyser;
        });
        const buffer = new Float32Array(peakChannels[0].fftSize);
        const frequencyBuffers = spectrumChannels.map((channel) => new Float32Array(channel.frequencyBinCount));
        // Attaching reroutes the media element. Install the output connection immediately.
        const node = meterContext.createMediaElementSource(audio);
        node.connect(meterContext.destination);
        node.connect(split);
        samplePeaks = (peaks) => {
          for (let index = 0; index < peakChannels.length; index += 1) {
            peakChannels[index].getFloatTimeDomainData(buffer);
            let peak = 0;
            for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
            peaks[index] = peak;
          }
        };
        sampleSpectrum = (bars) => {
          const minFrequency = 20;
          const maxFrequency = Math.min(20000, meterContext.sampleRate / 2);
          for (let channel = 0; channel < spectrumChannels.length; channel += 1) {
            spectrumChannels[channel].getFloatFrequencyData(frequencyBuffers[channel]);
            const data = frequencyBuffers[channel];
            for (let bar = 0; bar < bars[channel].length; bar += 1) {
              const low = minFrequency * (maxFrequency / minFrequency) ** (bar / bars[channel].length);
              const high = minFrequency * (maxFrequency / minFrequency) ** ((bar + 1) / bars[channel].length);
              const first = Math.max(1, Math.floor(low * data.length * 2 / meterContext.sampleRate));
              const last = Math.max(first + 1, Math.ceil(high * data.length * 2 / meterContext.sampleRate));
              let sum = 0;
              let count = 0;
              for (let index = first; index < Math.min(last, data.length); index += 1) {
                const db = data[index];
                if (Number.isFinite(db) && db > -100) {
                  sum += 10 ** (db / 10);
                  count += 1;
                }
              }
              bars[channel][bar] = count ? 10 * Math.log10(sum / count) : -100;
            }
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
    readSpectrum(bars) {
      if (currentAudio === audio && sampleSpectrum && meterContext.state === "running" &&
          !currentAudio.paused && !currentAudio.ended) sampleSpectrum(bars);
      else bars.forEach((channel) => channel.fill(-100));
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
