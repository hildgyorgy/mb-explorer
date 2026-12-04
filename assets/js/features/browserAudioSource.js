export function createBrowserAudioSource(audio) {
  let objectUrl = "";

  function releaseObjectUrl() {
    if (!objectUrl) return;
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }

  function prepare() {
    audio.pause();
    releaseObjectUrl();
  }

  function setSource(source) {
    objectUrl = source.kind === "file" ? URL.createObjectURL(source.value) : "";
    audio.src = source.kind === "file" ? objectUrl : source.value;
  }

  function clear() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    releaseObjectUrl();
  }

  return Object.freeze({ prepare, setSource, clear });
}
