function clamp(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeAlignmentWord(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function findDisplayWord(text, segmentText, fromIndex = 0) {
  const target = normalizeAlignmentWord(segmentText);

  if (target.length < 2) return null;

  const words = [...String(text).matchAll(/[\p{L}\p{N}]+/gu)];

  const found = words.find((word) => {
    return (
      word.index >= fromIndex &&
      normalizeAlignmentWord(word[0]).startsWith(target)
    );
  });

  if (!found) return null;

  return {
    charIndex: found.index,
    charLength: found[0].length,
    nextIndex: found.index + found[0].length,
  };
}

function decodeAudioBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function parseSSEEvent(block) {
  const data = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("\n");

  if (!data) return null;

  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

export function createVoice(getSettings) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let resumeTimer = 0;
let speechQueue = Promise.resolve();

  let audioContext = null;
  let audioAnalyser = null;
  let audioData = null;
  const audioSources = new WeakMap();

  function unlock() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;

      if (AudioContextClass) {
        if (!audioContext) {
          audioContext = new AudioContextClass();
          audioAnalyser = audioContext.createAnalyser();
          audioAnalyser.fftSize = 256;
          audioAnalyser.smoothingTimeConstant = 0.72;
          audioAnalyser.connect(audioContext.destination);
          audioData = new Uint8Array(audioAnalyser.fftSize);
        }

        if (audioContext.state === "suspended") {
          audioContext.resume().catch(() => {});
        }
      }
    } catch (error) {
      console.warn("Medidor de áudio indisponível:", error);
    }

    if (!getSettings().voice || !window.speechSynthesis) return;

    try {
      const primer = new SpeechSynthesisUtterance(" ");
      primer.lang = "pt-BR";
      primer.volume = 0.01;
      window.speechSynthesis.speak(primer);
    } catch {}
  }

  function attachAudioMeter(audio) {
    if (!audio || !audioContext || !audioAnalyser) return false;
    if (audioContext.state !== "running") return false;
    if (audioSources.has(audio)) return true;

    try {
      const source = audioContext.createMediaElementSource(audio);
      source.connect(audioAnalyser);
      audioSources.set(audio, source);
      return true;
    } catch (error) {
      console.warn("Medidor não conectado:", error);
      return false;
    }
  }

  function getAudioLevel() {
    if (
      audioAnalyser &&
      audioData &&
      audioContext?.state === "running" &&
      currentAudio &&
      !currentAudio.paused &&
      audioSources.has(currentAudio)
    ) {
      audioAnalyser.getByteTimeDomainData(audioData);

      let sum = 0;

      for (let i = 0; i < audioData.length; i++) {
        const sample = (audioData[i] - 128) / 128;
        sum += sample * sample;
      }

      const rms = Math.sqrt(sum / audioData.length);
      return Math.max(0, Math.min(1, (rms - 0.012) * 5));
    }

    if (currentAudio && !currentAudio.paused) {
      return 0.10 + Math.abs(Math.sin(currentAudio.currentTime * 12)) * 0.12;
    }

    if (window.speechSynthesis?.speaking) {
      return 0.10 + Math.abs(Math.sin(performance.now() * 0.012)) * 0.16;
    }

    return 0;
  }

  function voices() {
    const list = window.speechSynthesis?.getVoices() || [];
    const rank = (item) => (/^pt/i.test(item.lang) ? 0 : /^en/i.test(item.lang) ? 1 : 2);
    return [...list].sort((a, b) => rank(a) - rank(b) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
  }

  function speakSystem(text, settings, onBoundary) {
    if (!window.speechSynthesis) return Promise.resolve();

    return new Promise((resolve) => {
      const synth = window.speechSynthesis;
      synth.cancel();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "pt-BR";
      utterance.rate = clamp(settings.rate, 0.6, 1.3, 0.95);
      utterance.pitch = clamp(settings.pitch, 0.4, 1.6, 0.85);

      const available = synth.getVoices();
      const chosen = available.find((item) => item.voiceURI === settings.voiceURI);
      const voice = chosen || available.find((item) => /pt-BR/i.test(item.lang)) || available.find((item) => /^pt/i.test(item.lang));
      if (voice) utterance.voice = voice;

      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        window.clearInterval(resumeTimer);
        resolve();
      };

      utterance.onend = finish;
      utterance.onerror = finish;
      utterance.onboundary = (event) => {
        if (event.name === "word" && typeof onBoundary === "function") {
          onBoundary({
            charIndex: event.charIndex,
            charLength: event.charLength || 0,
          });
        }
      };

      synth.speak(utterance);

      window.clearInterval(resumeTimer);
      resumeTimer = window.setInterval(() => {
        if (!synth.speaking) {
          window.clearInterval(resumeTimer);
          return;
        }
        synth.resume();
      }, 4000);
    });
  }
  let currentAudio = null;

  async function playStream(text) {
    const mediaSource = new MediaSource();
    const audio = new Audio();
    const audioUrl = URL.createObjectURL(mediaSource);

    audio.src = audioUrl;
    currentAudio = audio;
    attachAudioMeter(audio);

    try {
      await new Promise((resolve, reject) => {
        let sourceBuffer;
        let reader;
        let queue = [];
        let readingDone = false;
        let settled = false;

        const fail = (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        };

        const finish = () => {
          if (
            readingDone &&
            sourceBuffer &&
            !sourceBuffer.updating &&
            queue.length === 0 &&
            mediaSource.readyState === "open"
          ) {
            mediaSource.endOfStream();
          }
        };

        const appendNext = () => {
          if (!sourceBuffer || sourceBuffer.updating) return;

          if (queue.length) {
            sourceBuffer.appendBuffer(queue.shift());
          } else {
            finish();
          }
        };

        audio.onended = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };

        audio.onerror = () => fail(new Error("Erro ao reproduzir streaming."));

        mediaSource.addEventListener("sourceopen", async () => {
          try {
            sourceBuffer = mediaSource.addSourceBuffer("audio/mpeg");

            sourceBuffer.addEventListener("updateend", appendNext);

            const response = await fetch("/api/tts-stream", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text }),
            });

            if (!response.ok || !response.body) {
              throw new Error("Streaming indisponível.");
            }

            reader = response.body.getReader();

            while (true) {
              const { done, value } = await reader.read();

              if (done) {
                readingDone = true;
                finish();
                break;
              }

              queue.push(value);

              if (!audio.paused) {
                appendNext();
              } else {
                appendNext();
              }

              if (audio.paused && sourceBuffer.buffered.length === 0) {
                sourceBuffer.addEventListener("updateend", async function startPlayback() {
                  sourceBuffer.removeEventListener("updateend", startPlayback);
                  try {
                    await audio.play();
                  } catch (error) {
                    fail(error);
                  }
                }, { once: true });
              }
            }
          } catch (error) {
            fail(error);
          }
        }, { once: true });
      });
    } finally {
      if (currentAudio === audio) currentAudio = null;
      audio.pause();
      URL.revokeObjectURL(audioUrl);
    }
  }

  async function playTimedStream(text, displayText, onBoundary) {
    const response = await fetch("/api/tts-stream-timed", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });

    if (!response.ok || !response.body) {
      throw new Error("Streaming sincronizado indisponível.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const audioChunks = [];
    const alignments = new Map();
    let buffer = "";

    function processEvent(block) {
      const data = parseSSEEvent(block);
      if (!data) return;

      if (data.audio_base64) {
        audioChunks.push(decodeAudioBase64(data.audio_base64));
      }

      if (data.alignment?.segments && Number.isFinite(data.chunk_seq)) {
        alignments.set(data.chunk_seq, {
          offset: Number(data.chunk_audio_offset_sec) || 0,
          segments: data.alignment.segments,
        });
      }
    }

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || "";

        for (const block of blocks) {
          processEvent(block);
        }
      }

      buffer += decoder.decode();

      if (buffer.trim()) {
        processEvent(buffer);
      }
    } finally {
      reader.releaseLock();
    }

    if (!audioChunks.length) {
      throw new Error("Nenhum áudio sincronizado foi recebido.");
    }

    const audioBlob = new Blob(audioChunks, {
      type: "audio/mpeg",
    });

    if (!audioContext) {
      throw new Error("AudioContext não inicializado.");
    }

    if (audioContext.state !== "running") {
      await audioContext.resume();
    }

    const audioBuffer = await audioContext.decodeAudioData(
      await audioBlob.arrayBuffer()
    );

    const source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioAnalyser || audioContext.destination);

    const startedAt = audioContext.currentTime;
    let stopped = false;
    let animationFrame = 0;
    let elapsed = 0;
    let lastSegment = -1;

    const segments = [];

    for (const alignment of alignments.values()) {
      for (const segment of alignment.segments) {
        const match = findDisplayWord(
          displayText,
          segment.text,
          segments.length ? segments[segments.length - 1].nextIndex : 0
        );

        if (!match) continue;

        segments.push({
          start: alignment.offset + Number(segment.start || 0),
          end: alignment.offset + Number(segment.end || 0),
          charIndex: match.charIndex,
          charLength: match.charLength,
          nextIndex: match.nextIndex,
        });
      }
    }

    segments.sort((a, b) => a.start - b.start);

    const playback = {
      get paused() {
        return stopped;
      },

      get currentTime() {
        return stopped
          ? elapsed
          : Math.max(0, audioContext.currentTime - startedAt);
      },

      pause() {
        if (stopped) return;

        elapsed = Math.max(0, audioContext.currentTime - startedAt);
        stopped = true;
        cancelAnimationFrame(animationFrame);

        try {
          source.stop();
        } catch {}
      },
    };

    currentAudio = playback;

    console.log("[JARVIS] Iniciando Fish Audio via Web Audio.");

    try {
      await new Promise((resolve, reject) => {
        source.onended = () => {
          elapsed = audioBuffer.duration;
          stopped = true;
          cancelAnimationFrame(animationFrame);
          resolve();
        };

        function updateHighlight() {
          if (stopped) return;

          const currentTime = audioContext.currentTime - startedAt;

          const index = segments.findIndex(
            (segment) =>
              currentTime >= segment.start &&
              currentTime < segment.end
          );

          if (index >= 0 && index !== lastSegment) {
            lastSegment = index;

            onBoundary?.({
              charIndex: segments[index].charIndex,
              charLength: segments[index].charLength,
            });
          }

          animationFrame = requestAnimationFrame(updateHighlight);
        }

        try {
          source.start(0);
          updateHighlight();
        } catch (error) {
          reject(error);
        }
      });

      console.log("[JARVIS] Fish Audio reproduzido com sucesso.");
    } finally {
      cancelAnimationFrame(animationFrame);

      if (currentAudio === playback) {
        currentAudio = null;
      }

      playback.pause();
      source.disconnect();
    }
  }
  
  async function speak(text, overrides = {}, onBoundary) {
    const settings = { ...getSettings(), ...overrides };

    if (!settings.voice || !text) return;

    const speechText = String(text)
      .replace(/J\s*\.?\s*A\s*\.?\s*R\s*\.?\s*V\s*\.?\s*I\s*\.?\s*S\s*\.?/gi, "Jarvis")
      .replace(/\b(\d{1,2}):([0-5]\d)\s*(UTC|GMT)\b/gi, (_, horas, minutos) => `${Number(horas)} horas e ${minutos} minutos, no horário universal`)
      .replace(/\b(\d{1,2}):([0-5]\d)\b/g, (_, horas, minutos) => `${Number(horas)} horas e ${minutos} minutos`)
      .replace(/([1-5])(?:\uFE0F?\u20E3)\s*/g, (_, number) => {
        const topics = [
          "Primeiro assunto",
          "Segundo assunto",
          "Terceiro assunto",
          "Quarto assunto",
          "Quinto assunto",
        ];
        return `. ${topics[Number(number) - 1]}: `;
      })
      .replace(/\b(\d{4})\s*[-\u2013\u2014]\s*(\d{4})\b/g, "$1 até $2")
      .replace(/\([^)]*\)/g, "")
.replace(/(^|\n)\s*\d+[.)]\s*/g, "$1")
      .replace(/(^|\n)[ \t]*[-??]\s*/g, "$1")
      .replace(/\s[-??]\s/g, ", ")
      .replace(/\.(?=\s|$)/g, " ")
      .replace(/[\u2022\u25AA\u25CF]/g, ", ")
      .replace(/[\u2190-\u2195\u21D0-\u21D4]/g, (symbol) => ({
        [String.fromCodePoint(0x2190)]: " seta para a esquerda ",
        [String.fromCodePoint(0x2191)]: " seta para cima ",
        [String.fromCodePoint(0x2192)]: " seta para a direita ",
        [String.fromCodePoint(0x2193)]: " seta para baixo ",
        [String.fromCodePoint(0x2194)]: " seta para os dois lados ",
        [String.fromCodePoint(0x2195)]: " seta para cima e para baixo ",
        [String.fromCodePoint(0x2196)]: " seta diagonal para cima e esquerda ",
        [String.fromCodePoint(0x2197)]: " seta diagonal para cima e direita ",
        [String.fromCodePoint(0x2198)]: " seta diagonal para baixo e direita ",
        [String.fromCodePoint(0x2199)]: " seta diagonal para baixo e esquerda ",
        [String.fromCodePoint(0x21D0)]: " seta dupla para a esquerda ",
        [String.fromCodePoint(0x21D1)]: " seta dupla para cima ",
        [String.fromCodePoint(0x21D2)]: " seta dupla para a direita ",
        [String.fromCodePoint(0x21D3)]: " seta dupla para baixo ",
        [String.fromCodePoint(0x21D4)]: " seta dupla para os dois lados "
      })[symbol] || " ")
      .replaceAll(String.fromCodePoint(0x00A9), " direitos autorais ")
      .replaceAll(String.fromCodePoint(0x00AE), " marca registrada ")
      .replaceAll(String.fromCodePoint(0x2122), " marca comercial ")
      .replaceAll(String.fromCodePoint(0x00B0), " graus ")
      .replaceAll(String.fromCodePoint(0x00B1), " mais ou menos ")
      .replaceAll(String.fromCodePoint(0x00D7), " vezes ")
      .replaceAll(String.fromCodePoint(0x00F7), " dividido por ")
      .replaceAll(String.fromCodePoint(0x2264), " menor ou igual a ")
      .replaceAll(String.fromCodePoint(0x2265), " maior ou igual a ")
      .replaceAll(String.fromCodePoint(0x2260), " diferente de ")
      .replaceAll(String.fromCodePoint(0x2248), " aproximadamente ")
      .replaceAll(String.fromCodePoint(0x221E), " infinito ")
      .replaceAll(String.fromCodePoint(0x221A), " raiz quadrada de ")
      .replace(/\s{2,}/g, " ")
      .trim();

    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }

    window.speechSynthesis?.cancel();

            try {
      try {
        await playTimedStream(speechText, text, onBoundary);
      } catch (timedError) {
        console.warn("Áudio sincronizado indisponível:", timedError);
        await playStream(speechText);
      }
    } catch (error) {
      console.error("Falha no Fish Audio; usando voz do navegador:", error);

      if (currentAudio) {
        currentAudio.pause();
        currentAudio = null;
      }

      await speakSystem(text, settings, onBoundary);
    }
  }

  function enqueueSpeech(text, overrides = {}, onBoundary) {
    speechQueue = speechQueue
      .catch(() => {})
      .then(() => speak(text, overrides, onBoundary));

    return speechQueue;
  
  }
  function listen({ onPartial }) {
    if (!Recognition) return null;
    const recognition = new Recognition();
    recognition.lang = "pt-BR";
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    let finalText = "";
    let failed = "";
    const done = new Promise((resolve, reject) => {
      recognition.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalText += piece;
          else interim += piece;
        }
        onPartial?.((finalText || interim).trim());
      };
      recognition.onerror = (event) => {
        if (event.error === "aborted" || event.error === "no-speech") return;
        failed = event.error || "falha no microfone";
      };
      recognition.onend = () => {
        if (failed) reject(new Error(failed));
        else resolve(finalText.trim());
      };
    });
    recognition.start();
    return { done, stop: () => recognition.stop() };
  }

  async function record() {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((type) =>
      window.MediaRecorder?.isTypeSupported(type),
    );
    if (!window.MediaRecorder) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error("Este Safari não grava áudio.");
    }
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    const stopped = new Promise((resolve) => {
      recorder.addEventListener("stop", () => {
        stream.getTracks().forEach((track) => track.stop());
        resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/mp4" }));
      });
    });
    recorder.start();
    return {
      stop: () => {
        if (recorder.state !== "inactive") recorder.stop();
        return stopped;
      },
    };
  }

  async function transcribe(blob) {
    const settings = getSettings();
    const base = "/api/groq";
    
    const body = new FormData();
    const extension = blob.type.includes("webm") ? "webm" : "m4a";
    body.append("file", blob, `fala.${extension}`);
    body.append("model", settings.whisperModel || "whisper-large-v3");
    body.append("language", "pt");
    const response = await fetch(`${base}/audio/transcriptions`, {
      method: "POST",
      headers: { },
      body,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || "A transcrição falhou.");
    return String(data.text || "").trim();
  }

  return {
    speak,
    enqueueSpeech,
    unlock,
    getAudioLevel,
    voices,
    listen,
    record,
    transcribe,
    hasRecognizer: Boolean(Recognition),
  };
}






