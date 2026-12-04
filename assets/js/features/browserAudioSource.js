export function createBrowserAudioSource(audio) {
  let objectUrl = "";

  function releaseObjectUrl() {
    if (!objectUrl) return;
    URL.revokeObjectURL(objectUrl);
    objectUrl = "";
  }

  function setSource(source) {
    const nextObjectUrl = source.kind === "file" ? URL.createObjectURL(source.value) : "";
    try {
      audio.pause();
      audio.src = nextObjectUrl || source.value;
    } catch (error) {
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
      throw error;
    }
    releaseObjectUrl();
    objectUrl = nextObjectUrl;
  }

  function clear() {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    releaseObjectUrl();
  }

  return Object.freeze({ setSource, clear });
}
