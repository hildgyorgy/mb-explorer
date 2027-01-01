import { SPECTRUM_MIN_HZ, SPECTRUM_MAX_HZ, SPECTRUM_BAR_COUNT } from "../core/config.js";

function createSpectrumBands(binWidth, binCount) {
  const span = SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ;
  return Array.from({ length: SPECTRUM_BAR_COUNT }, (_, bar) => {
    const low = SPECTRUM_MIN_HZ * span ** (bar / SPECTRUM_BAR_COUNT) / binWidth;
    const high = SPECTRUM_MIN_HZ * span ** ((bar + 1) / SPECTRUM_BAR_COUNT) / binWidth;
    // Skip DC and leave bands beyond the available FFT bins empty.
    const first = Math.max(1, Math.floor(low + .5));
    const end = Math.min(binCount, Math.ceil(high + .5));
    const weights = [];
    for (let bin = first; bin < end; bin += 1) {
      // Share a bin's power by overlap so narrow neighbors never receive a full copy.
      weights.push(Math.min(high, bin + .5) - Math.max(low, bin - .5));
    }
    return { first, weights };
  });
}

// Convert Web Audio's normalized, one-sided Blackman FFT to mean-square PCM power.
const spectrumPowerScale = 2 / (.42 ** 2 + (.5 ** 2 + .08 ** 2) / 2);

export function createBrowserPlayback({ audio: initialAudio = new Audio(), onPlayingChange, onPositionChange, onEnded, onError }) {
  let audio = initialAudio;
  let currentAudio = audio;
  let directAudio;
  let meterContext;
  let meterSplit;
  let capture;
  let captureEnabled = false;
  let webAudioOutput = false;
  let meterRequest = 0;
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
      releaseCapture();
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
    releaseCapture();
    currentAudio.pause();
    currentAudio.removeAttribute("src");
    currentAudio.load();
    releaseObjectUrl();
  }

  function setPlaying(playing) {
    const intent = ++playIntent;
    if (!playing) currentAudio.pause();
    else if (currentAudio.src) {
      if (currentAudio === audio && (webAudioOutput || captureEnabled) && meterContext.state !== "running") {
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
          releaseCapture();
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
    bind("playing", () => {
      if (!captureEnabled || capture || element !== audio) return;
      try {
        // Reattach after the new source has started producing audio.
        capture = startCapture();
      } catch (error) {
        console.warn("Could not capture the new track for the stereo meter:", error);
      }
    });
  }
  bindAudioEvents(audio);

  function canMeter() {
    return !!currentAudio.src && typeof globalThis.AudioContext === "function";
  }

  function hasMeterSignal() {
    return canMeter() && currentAudio === audio;
  }

  function startCapture() {
    const stream = audio.captureStream();
    const controller = new AbortController();
    const signal = controller.signal;
    let node;
    let track;
    function syncTrack() {
      const next = stream.getAudioTracks().find((item) => item.readyState === "live");
      if (next === track) return;
      node?.disconnect();
      node = undefined;
      track = undefined;
      if (next) {
        node = meterContext.createMediaStreamSource(new MediaStream([next]));
        node.connect(meterSplit);
        track = next;
      }
    }
    const stop = () => {
      controller.abort();
      node?.disconnect();
      stream.getTracks().forEach((item) => item.stop());
    };
    try {
      syncTrack();
      stream.addEventListener("addtrack", syncTrack, { signal });
      stream.addEventListener("removetrack", syncTrack, { signal });
      return { stop, get active() { return track?.readyState === "live"; } };
    } catch (error) {
      stop();
      throw error;
    }
  }

  function releaseCapture() {
    capture?.stop();
    capture = undefined;
  }

  function stopMeter() {
    meterRequest += 1;
    captureEnabled = false;
    releaseCapture();
    if (webAudioOutput) restoreNativeOutput();
    if (meterContext) {
      void meterContext.close().catch(() => {});
      meterContext = undefined;
      meterSplit = undefined;
      samplePeaks = undefined;
      sampleSpectrum = undefined;
    }
  }

  function restoreNativeOutput() {
    // A media element stays attached to its Web Audio source even after disconnect.
    const previous = audio;
    const replacement = new Audio();
    const wasCurrent = currentAudio === previous;
    const resume = wasCurrent && !previous.paused && !previous.ended;
    if (wasCurrent && previous.src) {
      if (previous.crossOrigin != null) replacement.crossOrigin = previous.crossOrigin;
      replacement.src = previous.src;
      replacement.defaultPlaybackRate = previous.playbackRate;
      replacement.playbackRate = previous.playbackRate;
      replacement.volume = previous.volume;
      replacement.muted = previous.muted;
      // Before metadata arrives, currentTime sets the initial playback position.
      if (previous.currentTime > 0) replacement.currentTime = previous.currentTime;
    }
    bindAudioEvents(replacement);
    audio = replacement;
    webAudioOutput = false;
    if (wasCurrent) {
      currentAudio = replacement;
      playIntent += 1;
    }

    previous.pause();
    previous.removeAttribute("src");
    previous.load();
    if (resume) {
      // Invoke play in the close gesture and ignore failures from superseded requests.
      const started = setPlaying(true);
      const request = playIntent;
      void Promise.resolve(started).catch((error) => {
        if (playIntent === request && currentAudio === replacement) onError?.(error);
      });
    }
  }

  function requestPlaybackAudioSession() {
    // Keep the playback category when output moves from <audio> to Web Audio.
    try {
      const session = globalThis.navigator?.audioSession;
      if (session && session.type !== "playback") session.type = "playback";
    } catch {
      // The session category override is optional.
    }
  }

  async function startMeter() {
    const request = ++meterRequest;
    if (!hasMeterSignal()) return "unavailable";
    const canCapture = typeof audio.captureStream === "function" && typeof globalThis.MediaStream === "function";
    try {
      if (!canCapture && !webAudioOutput) requestPlaybackAudioSession();
      meterContext ??= new AudioContext();
      if (meterContext.state !== "running") await meterContext.resume();
      if (request !== meterRequest || !hasMeterSignal() || meterContext.state !== "running") return "unavailable";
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
          // Use a longer window for bass resolution. The view handles motion smoothing.
          analyser.fftSize = 16384;
          analyser.smoothingTimeConstant = 0;
          split.connect(analyser, index);
          return analyser;
        });
        const buffer = new Float32Array(peakChannels[0].fftSize);
        const frequencyBuffers = spectrumChannels.map((channel) => new Float32Array(channel.frequencyBinCount));
        const powers = new Float32Array(spectrumChannels[0].frequencyBinCount);
        const binCount = spectrumChannels[0].frequencyBinCount;
        const bands = createSpectrumBands(meterContext.sampleRate / spectrumChannels[0].fftSize, binCount);
        meterSplit = split;
        samplePeaks = (peaks) => {
          for (let index = 0; index < peakChannels.length; index += 1) {
            peakChannels[index].getFloatTimeDomainData(buffer);
            let peak = 0;
            for (const sample of buffer) peak = Math.max(peak, Math.abs(sample));
            peaks[index] = peak;
          }
        };
        sampleSpectrum = (bars) => {
          for (let channel = 0; channel < spectrumChannels.length; channel += 1) {
            spectrumChannels[channel].getFloatFrequencyData(frequencyBuffers[channel]);
            const data = frequencyBuffers[channel];
            for (let bin = 1; bin < data.length; bin += 1) {
              powers[bin] = Number.isFinite(data[bin]) ? 10 ** (data[bin] / 10) : 0;
            }
            for (let bar = 0; bar < bands.length; bar += 1) {
              const { first, weights } = bands[bar];
              let sum = 0;
              for (let index = 0; index < weights.length; index += 1) {
                sum += powers[first + index] * weights[index];
              }
              bars[channel][bar] = Math.max(-100, 10 * Math.log10(sum * spectrumPowerScale));
            }
          }
        };
      }
      if (webAudioOutput || capture) return "active";
      if (canCapture) {
        try {
          if (!audio.paused && (audio.readyState ?? 3) >= 3) capture = startCapture();
          captureEnabled = true;
          return "active";
        } catch (error) {
          console.warn("Could not capture audio for the stereo meter:", error);
          requestPlaybackAudioSession();
        }
      }
      captureEnabled = false;
      // Attaching reroutes this element. Closing the meters swaps it for a native one.
      const node = meterContext.createMediaElementSource(audio);
      node.connect(meterContext.destination);
      node.connect(meterSplit);
      webAudioOutput = true;
      return "active";
    } catch (error) {
      console.warn("Could not start the stereo meter:", error);
      return "unavailable";
    }
  }

  function meterCanRead() {
    return currentAudio === audio && (webAudioOutput || capture?.active) &&
      meterContext.state === "running" && !audio.paused && !audio.ended;
  }

  return Object.freeze({
    setSource,
    clear,
    setPlaying,
    startMeter,
    stopMeter,
    readPeaks(peaks) {
      if (meterCanRead()) {
        samplePeaks(peaks);
      } else {
        peaks.fill(0);
      }
    },
    readSpectrum(bars) {
      if (meterCanRead()) sampleSpectrum(bars);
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
