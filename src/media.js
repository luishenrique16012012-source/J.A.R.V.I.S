export function createMediaCenter() {
  const mediaCenter = document.querySelector("#media-center");
  const mediaToggle = document.querySelector("#media-toggle");

  mediaToggle?.addEventListener("click", () => {
    const collapsed = mediaCenter.classList.toggle("collapsed");

    mediaToggle.textContent = collapsed
      ? "+ ABRIR CENTRAL"
      : "− RECOLHER CENTRAL";

    mediaToggle.setAttribute("aria-expanded", String(!collapsed));
  });
  const fileInput = document.querySelector("#media-files");
  const library = document.querySelector("#media-library");
  const status = document.querySelector("#media-status");
  const audio = document.querySelector("#media-audio");
  const video = document.querySelector("#media-video");
  const audioMode = document.querySelector("#media-audio-mode");
  const videoMode = document.querySelector("#media-video-mode");
  const youtubeQuery = document.querySelector("#youtube-query");
  const youtubeSearchButton = document.querySelector("#youtube-search-button");
  const youtubeResults = document.querySelector("#youtube-results");
  const youtubePlayer = document.querySelector("#youtube-player");
  const youtubePlayerContainer = document.querySelector("#youtube-player-container");

  async function searchYouTube(requestedQuery = "", autoPlay = false) {
    const query = String(requestedQuery || youtubeQuery?.value || "").trim();
    if (youtubeQuery && requestedQuery) youtubeQuery.value = query;

    if (!query) {
      status.textContent = "DIGITE O QUE DESEJA PESQUISAR.";
      return;
    }

    youtubeSearchButton.disabled = true;
    youtubeResults.replaceChildren();

    status.textContent = "PESQUISANDO NO YOUTUBE...";

    try {
      const response = await fetch(
        "/api/youtube/search?q=" + encodeURIComponent(query)
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Falha na pesquisa.");
      }

      if (!data.results?.length) {
        status.textContent = "NENHUM RESULTADO ENCONTRADO.";
        return;
      }

      for (const item of data.results) {
        if (!/^[a-zA-Z0-9_-]{11}$/.test(item.videoId)) continue;

        const button = document.createElement("button");
        button.type = "button";
        button.textContent = item.title + " — " + item.channelTitle;

        button.addEventListener("click", () => {
          audio.pause();
          video.pause();
          releaseCurrentUrl();

          youtubePlayer.src =
            "https://www.youtube-nocookie.com/embed/" +
            encodeURIComponent(item.videoId) +
            "?autoplay=1";

          youtubePlayerContainer.hidden = false;
          status.textContent = "REPRODUZINDO: " + item.title;
        });

        youtubeResults.append(button);
      }

      status.textContent = "RESULTADOS DO YOUTUBE: " + youtubeResults.children.length;
      if (autoPlay) youtubeResults.querySelector("button")?.click();
    } catch (error) {
      status.textContent = "ERRO: " + error.message;
    } finally {
      youtubeSearchButton.disabled = false;
    }
  }

  youtubeSearchButton?.addEventListener("click", searchYouTube);

  youtubeQuery?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      searchYouTube();
    }
  });

  if (!fileInput || !library || !status || !audio || !video) {
    console.warn("Media Center: elementos HTML não encontrados.");
    return () => {};
  }

  window.addEventListener("jarvis:play-media", (event) => {
    const query = event.detail?.query;

    if (!query) return;

    if (!youtubeQuery || !youtubeSearchButton || !youtubeResults ||
        !youtubePlayer || !youtubePlayerContainer) {
      status.textContent = "CONTROLES DO YOUTUBE NÃO ENCONTRADOS.";
      return;
    }

    searchYouTube(query, true);
  });

  const files = [];
  let currentMode = "audio";
  let currentUrl = null;

  function releaseCurrentUrl() {
    if (currentUrl) {
      URL.revokeObjectURL(currentUrl);
      currentUrl = null;
    }
  }

  function showMode(mode) {
    currentMode = mode;
    audio.hidden = mode !== "audio";
    video.hidden = mode !== "video";

    status.textContent = mode === "audio"
      ? "MODO DE ÁUDIO"
      : "MODO DE VÍDEO";

    renderLibrary();
  }

  function playFile(item) {
    const isAudio = item.file.type.startsWith("audio/");
    const isVideo = item.file.type.startsWith("video/");

    if (!isAudio && !isVideo) return;

    releaseCurrentUrl();

    audio.pause();
    video.pause();

    audio.removeAttribute("src");
    video.removeAttribute("src");

    currentMode = isAudio ? "audio" : "video";
    audio.hidden = !isAudio;
    video.hidden = isAudio;

    currentUrl = URL.createObjectURL(item.file);

    const player = isAudio ? audio : video;
    player.src = currentUrl;
    player.load();

    status.textContent = "REPRODUZINDO: " + item.file.name;
    player.play().catch(() => {
      status.textContent = "PRONTO PARA REPRODUÇÃO: " + item.file.name;
    });
  }

  function renderLibrary() {
    library.replaceChildren();

    const visibleFiles = files.filter(({ file }) =>
      currentMode === "audio"
        ? file.type.startsWith("audio/")
        : file.type.startsWith("video/")
    );

    if (!visibleFiles.length) {
      const message = document.createElement("p");
      message.textContent = currentMode === "audio"
        ? "Nenhum arquivo de áudio carregado."
        : "Nenhum arquivo de vídeo carregado.";
      library.append(message);
      return;
    }

    for (const item of visibleFiles) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.file.name;
      button.addEventListener("click", () => playFile(item));
      library.append(button);
    }
  }

  fileInput.addEventListener("change", () => {
    const selectedFiles = Array.from(fileInput.files || []);

    for (const file of selectedFiles) {
      if (!file.type.startsWith("audio/") && !file.type.startsWith("video/")) {
        continue;
      }

      files.push({ file });
    }

    fileInput.value = "";
    renderLibrary();

    status.textContent = files.length
      ? files.length + " ARQUIVO(S) CARREGADO(S)"
      : "NENHUM ARQUIVO COMPATÍVEL";
  });

  audioMode?.addEventListener("click", () => {
    audio.pause();
    video.pause();
    showMode("audio");
  });

  videoMode?.addEventListener("click", () => {
    audio.pause();
    video.pause();
    showMode("video");
  });

  audio.addEventListener("ended", releaseCurrentUrl);
  video.addEventListener("ended", releaseCurrentUrl);

  showMode("audio");

  return () => {
    audio.pause();
    video.pause();
    releaseCurrentUrl();
    audio.removeAttribute("src");
    video.removeAttribute("src");
    files.length = 0;
  };
}


