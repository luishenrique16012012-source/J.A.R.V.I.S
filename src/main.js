import "./style.css";
import { askModel, askWebSearch, localReply, parseCommand } from "./brain.js";
import { perform } from "./actions.js";
import { createVoice } from "./voice.js";
import { getMemoryContext, processMemoryCommand } from "./memory.js";
import { startHud } from "./hud.js";
import { loadHistory, saveHistory } from "./conversation.js";
import { createMediaCenter } from "./media.js";

const STORAGE_KEY = "jarvis-settings";
const DEFAULTS = {
  userName: "",
  voice: true,
  voiceURI: "",
  rate: 0.95,
  pitch: 0.85,
  apiBase: "https://api.groq.com/openai/v1",
  apiKey: "",
  textModel: "openai/gpt-oss-120b",
  whisperModel: "whisper-large-v3",
};

const statusEl = document.querySelector("#status");
const heardEl = document.querySelector("#heard");
const replyEl = document.querySelector("#reply");
const clockEl = document.querySelector("#clock");
const core = document.querySelector("#core");
const form = document.querySelector("#composer");
const commandInput = document.querySelector("#command");
const chatForm = document.querySelector("#chat-composer");
const chatInput = document.querySelector("#chat-input");
const settingsEl = document.querySelector("#settings");
const hintEl = document.querySelector("#install-hint");
const timerEl = document.querySelector("#timer");
const flashEl = document.querySelector("#flashlight");
const cameraLayer = document.querySelector("#camera-layer");
const cameraVideo = document.querySelector("#camera");

let settings = loadSettings();
let mode = "boot";
let busy = false;
let history = loadHistory();
let lastReply = "";
let capture = null;
let continuousListening = false;
let continuousListenTimer = 0;
let pendingSpeech = Promise.resolve();
let cameraStream = null;
let deadline = 0;

let typingQueue = "";
let displayedText = "";
let typingTimer = null;
let replyClearTimer = null;
let replyVersion = 0;
let typingSpeed = 120;

let spokenWordStart = -1;
let spokenWordEnd = -1;

function renderReply(text) {
  replyEl.replaceChildren();

  if (
    spokenWordStart >= 0 &&
    spokenWordEnd > spokenWordStart &&
    spokenWordStart < text.length
  ) {
    const start = spokenWordStart;
    const end = Math.min(spokenWordEnd, text.length);

    replyEl.append(document.createTextNode(text.slice(0, start)));

    const word = document.createElement("span");
    word.className = "spoken-word";
    word.textContent = text.slice(start, end);

    replyEl.append(word);
    replyEl.append(document.createTextNode(text.slice(end)));
  } else {
    replyEl.textContent = text;
  }

  replyEl.scrollTop = replyEl.scrollHeight;
}

function showTypingText(newText) {
  typingQueue = newText;

  if (typingTimer) return;

  function typeNext() {
    if (!typingQueue.startsWith(displayedText)) {
      displayedText = "";
    }

    const remaining = typingQueue.slice(displayedText.length);

    if (!remaining) {
      typingTimer = null;
      return;
    }

    const nextSpace = remaining.indexOf(" ");
    const nextNewline = remaining.indexOf("\n");

    let nextPosition = remaining.length;

    if (nextSpace !== -1) {
      nextPosition = Math.min(nextPosition, nextSpace + 1);
    }

    if (nextNewline !== -1) {
      nextPosition = Math.min(nextPosition, nextNewline + 1);
    }

    displayedText += remaining.slice(0, nextPosition);
    renderReply(displayedText);

    typingTimer = setTimeout(typeNext, typingSpeed);
  }

  typeNext();
}

const voice = createVoice(() => settings);
startHud(document.querySelector("#hud"), () => mode, voice.getAudioLevel);

const host = {
  get lastReply() {
    return lastReply;
  },
  setFlashlight(on) {
    flashEl.classList.toggle("hidden", !on);
  },
  async setCamera(on) {
    if (!on) {
      cameraStream?.getTracks().forEach((track) => track.stop());
      cameraStream = null;
      cameraVideo.srcObject = null;
      cameraLayer.classList.add("hidden");
      return;
    }
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
        audio: false,
      });
    } catch {
      throw new Error("Não consegui abrir a câmera. Permita o acesso no Safari.");
    }
    cameraVideo.srcObject = cameraStream;
    cameraLayer.classList.remove("hidden");
  },
  startTimer(seconds) {
    deadline = Date.now() + seconds * 1000;
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    tickTimer();
  },
};

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    const merged = { ...DEFAULTS, ...saved };

    if (merged.textModel === "llama-3.3-70b-versatile") {
      merged.textModel = DEFAULTS.textModel;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    }

    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

const modeRead = document.querySelector("#mode-read");
const modeLabel = { boot: "BOOT", idle: "ONLINE", listen: "OUVINDO", think: "ANÁLISE", speak: "FALANDO" };

const diagCore = document.querySelector("#diag-core");
const diagVoice = document.querySelector("#diag-voice");
const diagNetwork = document.querySelector("#diag-network");
const diagStatus = document.querySelector("#diag-status");


function setDiagnosticState(element, state) {
  if (element) element.dataset.state = state;
}

function refreshDiagnostics() {
  if (diagVoice) {
    diagVoice.textContent = voice.hasRecognizer ? "READY" : "LIMITED";
    setDiagnosticState(diagVoice, voice.hasRecognizer ? "online" : "limited");
  }

  if (diagNetwork) {
    diagNetwork.textContent = navigator.onLine ? "ONLINE" : "OFFLINE";
    setDiagnosticState(diagNetwork, navigator.onLine ? "online" : "offline");
  }

  if (diagStatus && statusEl) {
    diagStatus.textContent =
      (statusEl.textContent.trim() || "STANDBY").toUpperCase();
    const status = statusEl.textContent.toLowerCase();
    const state = /erro|falha|offline/.test(status) ? "offline" : /process|pesquis|ouvindo|transcrevendo|falando/.test(status) ? "active" : "online";
    setDiagnosticState(diagStatus, state);
  }
}

if (statusEl && diagStatus) {
  new MutationObserver(refreshDiagnostics).observe(statusEl, {
    childList: true,
    characterData: true,
    subtree: true
  });
}

window.addEventListener("online", refreshDiagnostics);
window.addEventListener("offline", refreshDiagnostics);
refreshDiagnostics();


function setMode(next) {
  mode = next;
  if (diagCore) diagCore.textContent = modeLabel[next] || "ONLINE";
  setDiagnosticState(diagCore, ["listen", "think", "speak"].includes(next) ? "active" : "online");
  document.body.dataset.mode = next;
  const label = modeLabel[next] || "ONLINE";
  if (modeRead) modeRead.textContent = label;
  const modeTel = document.querySelector("#tel-mod");
  if (modeTel) modeTel.textContent = label.slice(0, 4);
}

let lastVoiceActivity = 0;

window.setInterval(() => {
  const level = voice.getAudioLevel();
  const speakingNow = Number.isFinite(level) && level > 0.025;

  if (speakingNow) {
    lastVoiceActivity = Date.now();
  }

  if (mode === "listen" || mode === "think") return;

  if (speakingNow && mode !== "speak") {
    setMode("speak");
    return;
  }

  if (
    mode === "speak" &&
    Date.now() - lastVoiceActivity > 700
  ) {
    setMode("idle");
  }
}, 100);


let cycle = 0;

function clock() {
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  cycle = (cycle + 1) % 1000;
  const azimuth = Math.round((now.getSeconds() * 6 + now.getMilliseconds() / 1000 * 6) % 360);
  document.querySelector("#tel-az").textContent = String(azimuth).padStart(3, "0");
  document.querySelector("#tel-el").textContent = String(20 + (azimuth % 50)).padStart(2, "0");
  document.querySelector("#tel-sig").textContent = mode === "listen" ? "99" : mode === "think" ? "84" : "96";
  document.querySelector("#tel-cycle").textContent = String(cycle).padStart(3, "0");
  document.querySelector("#tel-frm").textContent = String((cycle * 17) % 10000).padStart(4, "0");
  document.querySelector("#tel-hex").textContent = (cycle * 13).toString(16).slice(-2).toUpperCase().padStart(2, "0");
  const line = `AZ ${String(azimuth).padStart(3, "0")}  ·  CICLO ${String(cycle).padStart(3, "0")}  ·  ${modeLabel[mode] || "ONLINE"}  ·  CANAL DE VOZ  ·  MALHA LOCAL  ·  NÚCLEO ESTÁVEL  ·  `;
  document.querySelector("#ticker").textContent = line + line;
}

function tickTimer() {
  const left = deadline - Date.now();
  if (left <= 0) {
    deadline = 0;
    timerEl.classList.add("hidden");
    say("Tempo esgotado.");
    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("JARVIS", { body: "Tempo esgotado." });
    }
    return;
  }
  const total = Math.ceil(left / 1000);
  const minutes = String(Math.floor(total / 60)).padStart(2, "0");
  const seconds = String(total % 60).padStart(2, "0");
  timerEl.textContent = `T-${minutes}:${seconds}`;
  timerEl.classList.remove("hidden");
  window.setTimeout(tickTimer, 250);
}


function formatReply(text) {
  return String(text ?? "")
    // Remove marcações Markdown
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "")
.replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/`([^`]+)`/g, "$1")

    // Remove caracteres de formatação que atrapalham a voz
    .replace(/[\\*_`]/g, "")

    // Remove emojis
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\uFE0F\u200D]/gu, "")

    // Organiza os espaços
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function say(text, { skipVoice = false } = {}) {
  const formatted = formatReply(text);
  console.log("[JARVIS DISPLAY] say recebeu:", String(text).length, "caracteres");
  console.log("[JARVIS DISPLAY] texto formatado:", formatted.length, "caracteres");

  window.clearTimeout(replyClearTimer);
  const currentReply = ++replyVersion;

  lastReply = formatted;
  spokenWordStart = -1;
  spokenWordEnd = -1;

  if (skipVoice) {
    showTypingText(formatted);
  } else {
    window.clearTimeout(typingTimer);
    typingTimer = null;
    typingQueue = formatted;
    displayedText = formatted;
    renderReply(formatted);
  }

  const scheduleReplyClear = () => {
    if (currentReply !== replyVersion) return;

    replyClearTimer = window.setTimeout(() => {
      if (currentReply !== replyVersion) return;

      window.clearTimeout(typingTimer);
      typingTimer = null;
      typingQueue = "";
      displayedText = "";
      spokenWordStart = -1;
      spokenWordEnd = -1;
      replyEl.replaceChildren();
    }, 2500);
  };

  if (skipVoice) {
    pendingSpeech = Promise.resolve();
    pendingSpeech.then(scheduleReplyClear);
    return pendingSpeech;
  }

  pendingSpeech = voice.speak(formatted, {}, (event) => {
    spokenWordStart = event.charIndex;
    spokenWordEnd = event.charIndex + event.charLength;

    if (spokenWordEnd > displayedText.length) {
      displayedText = typingQueue.slice(0, spokenWordEnd);
    }

    renderReply(displayedText);
  }).catch((error) => {
    if (error?.name === "AbortError") return;
    statusEl.textContent = error.message || "A voz falhou.";
  }).then(() => {
    if (currentReply !== replyVersion) return;

    displayedText = formatted;
    typingQueue = formatted;
    renderReply(formatted);
  });

  pendingSpeech.then(scheduleReplyClear);

  return pendingSpeech;
}

async function handle(raw) {
  const text = raw.trim();
  if (!text || busy) return;
  voice.unlock();
  busy = true;
  heardEl.textContent = text;
  setMode("think");
  statusEl.textContent = "PROCESSANDO";
  try {
    addToHistory("user", text);

    // Memória é processada antes dos comandos gerais e antes da IA.
    // Assim funciona mesmo sem chave de API.
    const memoryReply = processMemoryCommand(text);
    if (memoryReply) {
      addToHistory("assistant", memoryReply);
      say(memoryReply);
      return;
    }

    
    let intent = parseCommand(text);

    // Pesquisas expl?citas usam a pesquisa web integrada da Groq.
    if (intent?.action === "search" && settings.apiKey) {
      statusEl.textContent = "PESQUISANDO NA WEB";
      say("Certamente, senhor. Vou consultar as fontes mais recentes.");
      intent = await askWebSearch(history, settings);
    }

    let progressiveSpeechStarted = false;
    let progressiveSpeechQueue = Promise.resolve();
    let progressiveSpokenLength = 0;
    
    if (!intent) {
      if (settings.apiKey) {
        intent = await askModel(
          history,
          settings,
          getMemoryContext(),
          (partialText, action) => {
            showTypingText(formatReply(partialText));
    
            if (action !== "none") return;
    
            const completeSentences = partialText.match(/.*?[.!?](?:\s|$)/g) || [];
    
            const completedText = completeSentences.join("");
            const newText = completedText.slice(progressiveSpokenLength);
    
            const sentenceCount = (newText.match(/[.!?](?:\s|$)/g) || []).length;
            if (sentenceCount >= 2) {
              progressiveSpokenLength = completedText.length;
              progressiveSpeechStarted = true;
              progressiveSpeechQueue = voice.enqueueSpeech(newText.trim());
            }
          }
        );
    
        if (intent.action === "none" && intent.say) {
          const remainingText = intent.say.slice(progressiveSpokenLength);
    
          if (remainingText.trim()) {
            progressiveSpeechStarted = true;
            progressiveSpeechQueue = voice.enqueueSpeech(remainingText.trim());
          }
    
          if (progressiveSpeechStarted) {
            await progressiveSpeechQueue;
          }
        }
      } else {
        intent = localReply(text, history);
      }
    }

    const result = await perform(intent, host);
    let spoken = result.say;
    if (settings.userName && spoken === "Pois não. Estou ouvindo.") {
      spoken = `Pois não, ${settings.userName}. Estou ouvindo.`;
    }
    addToHistory("assistant", spoken);
    say(spoken, { skipVoice: progressiveSpeechStarted });
  } catch (error) {
    const errorMessage = error.message || "Algo falhou.";
    const isRateLimit = /rate limit|tokens per day|too many requests|\b429\b/i.test(errorMessage);

    const userMessage = isRateLimit
      ? "Senhor, atingimos temporariamente o limite diário de processamento. Assim que a cota for renovada, poderei continuar."
      : errorMessage;
    const lastMessage = history[history.length - 1];

    if (
      lastMessage?.role === "user" &&
      lastMessage.content === text
    ) {
      history = history.slice(0, -1);
      saveHistory(history);
    }

    addToHistory("assistant", userMessage);
    say(userMessage);
  } finally {    busy = false;
    if (mode === "think") {
      setMode("idle");
      statusEl.textContent = "SISTEMA ONLINE";
    }
  }
}

function scheduleContinuousListen(delay = 600) {
  window.clearTimeout(continuousListenTimer);
  if (!continuousListening) return;
  continuousListenTimer = window.setTimeout(startContinuousListen, delay);
}

function startContinuousListen() {
  if (!continuousListening || busy || capture || document.visibilityState !== "visible") return;

  if (!voice.hasRecognizer) {
    continuousListening = false;
    statusEl.textContent = "ESCUTA CONTINUA INDISPONIVEL";
    say("Este navegador nao oferece reconhecimento continuo de voz. Use o modo de escuta normal.");
    return;
  }

  try {
    const session = voice.listen({
      onPartial: (partial) => {
        heardEl.textContent = partial;
      }
    });

    capture = { kind: "speech", stop: () => session.stop() };
    setMode("listen");
    statusEl.textContent = "ESCUTA CONTINUA ATIVA";
    heardEl.textContent = "Pode falar.";

    session.done.then((text) => {
      if (capture?.kind !== "speech") return;
      capture = null;

      if (!continuousListening) {
        setMode("idle");
        statusEl.textContent = "ESCUTA CONTINUA DESATIVADA";
        return;
      }

      if (text) {
        handle(text);
      } else {
        setMode("idle");
        scheduleContinuousListen(700);
      }
    }).catch((error) => {
      if (capture?.kind !== "speech") return;
      capture = null;

      if (!continuousListening) return;

      continuousListening = false;
      setMode("idle");
      statusEl.textContent = "SISTEMA ONLINE";
      say(error.message || "O reconhecimento de voz falhou. A escuta continua foi desativada.");
    });
  } catch (error) {
    continuousListening = false;
    setMode("idle");
    statusEl.textContent = "SISTEMA ONLINE";
    say(error.message || "Nao consegui iniciar a escuta continua.");
    if (continuousListening) {
      const speechTask = pendingSpeech;
      speechTask.finally(() => {
        if (continuousListening) scheduleContinuousListen(600);
      });
    }
  }
}

async function toggleListen() {
  if (continuousListening) {
    continuousListening = false;
    window.clearTimeout(continuousListenTimer);

    if (capture?.kind === "speech") {
      const active = capture;
      capture = null;
      active.stop();
    }

    if (!busy) setMode("idle");
    statusEl.textContent = "ESCUTA CONTINUA DESATIVADA";
    return;
  }

  if (busy) return;

  if (capture?.kind === "record") {
    setMode("think");
    statusEl.textContent = "TRANSCREVENDO";
    const stop = capture.stop;
    capture = null;

    try {
      const text = await voice.transcribe(await stop());
      if (text) await handle(text);
      else say("Nao entendi. Pode repetir.");
    } catch (error) {
      say(error.message || "Nao consegui ouvir.");
    } finally {
      if (!busy) {
        setMode("idle");
        statusEl.textContent = "SISTEMA ONLINE";
      }
    }
    return;
  }

  voice.unlock();

  if (voice.hasRecognizer) {
    continuousListening = true;
    startContinuousListen();
    return;
  }

  setMode("listen");
  statusEl.textContent = "OUVINDO";
  heardEl.textContent = "Pode falar.";

  if (!settings.apiKey) {
    setMode("idle");
    statusEl.textContent = "SISTEMA ONLINE";
    commandInput.focus();
    say("Este Safari nao transcreve sozinho. Digite o comando, ou configure a conexao de inteligencia artificial para usar a gravacao.");
    return;
  }

  try {
    const recording = await voice.record();
    heardEl.textContent = "Gravando. Toque o nucleo de novo para enviar.";
    capture = { kind: "record", stop: () => recording.stop() };
  } catch {
    setMode("idle");
    statusEl.textContent = "SISTEMA ONLINE";
    say("Permita o microfone para eu ouvir. Voce tambem pode digitar.");
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") {
    window.clearTimeout(continuousListenTimer);

    if (capture?.kind === "speech") {
      const active = capture;
      capture = null;
      active.stop();
    }

    if (continuousListening) {
      statusEl.textContent = "ESCUTA PAUSADA";
    }
    return;
  }

  if (continuousListening) {
    scheduleContinuousListen(700);
  }
});

function formatSlider(value) {
  return Number(value).toFixed(2).replace(".", ",");
}

function fillVoiceList() {
  const select = document.querySelector("#voice-uri");
  const current = select.value || settings.voiceURI;
  const voices = voice.voices();
  select.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "";
  automatic.textContent = "Automática em português";
  select.append(automatic);
  const groups = new Map();
  for (const item of voices) {
    const key = item.lang || "outro";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  for (const [lang, items] of groups) {
    const group = document.createElement("optgroup");
    group.label = lang;
    for (const item of items) {
      const option = document.createElement("option");
      option.value = item.voiceURI;
      option.textContent = item.name;
      group.append(option);
    }
    select.append(group);
  }
  const known = [...select.querySelectorAll("option")].some((option) => option.value === current);
  select.value = known ? current : "";
}

function fillSettings() {
  document.querySelector("#user-name").value = settings.userName;
  document.querySelector("#voice-on").checked = settings.voice;
  document.querySelector("#voice-rate").value = settings.rate;
  document.querySelector("#voice-pitch").value = settings.pitch;
  document.querySelector("#rate-value").textContent = formatSlider(settings.rate);
  document.querySelector("#pitch-value").textContent = formatSlider(settings.pitch);
  fillVoiceList();
  markVoiceProfile(settings.rate, settings.pitch);
  document.querySelector("#api-base").value = settings.apiBase;
  document.querySelector("#api-key").value = settings.apiKey;
  document.querySelector("#text-model").value = settings.textModel;
  document.querySelector("#whisper-model").value = settings.whisperModel;
}

function voiceDraft() {
  return {
    voice: true,
    voiceURI: document.querySelector("#voice-uri").value,
    rate: Number(document.querySelector("#voice-rate").value),
    pitch: Number(document.querySelector("#voice-pitch").value),
  };
}

function markVoiceProfile(rate, pitch) {
  for (const button of document.querySelectorAll("#voice-profiles button")) {
    const same = Math.abs(Number(button.dataset.rate) - Number(rate)) < 0.021
      && Math.abs(Number(button.dataset.pitch) - Number(pitch)) < 0.021;
    button.setAttribute("aria-pressed", same ? "true" : "false");
  }
}

function showInstallHint() {
  const ios = /iPhone|iPad/i.test(navigator.userAgent);
  const standalone = window.navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  if (!window.isSecureContext) {
    hintEl.textContent = "Abra por HTTPS para liberar microfone e câmera.";
    hintEl.classList.remove("hidden");
    return;
  }
  if (ios && !standalone) {
    hintEl.textContent = "No Safari: Compartilhar, depois Adicionar à Tela de Início.";
    hintEl.classList.remove("hidden");
  }
}
function renderChatHistory() {
  const chatMessages = document.querySelector("#chat-messages");
  if (!chatMessages) return;

  chatMessages.replaceChildren();

  if (!history.length) {
    const empty = document.createElement("div");
    empty.className = "chat-empty";

    const label = document.createElement("span");
    label.textContent = "J.A.R.V.I.S.";

    const paragraph = document.createElement("p");
    paragraph.textContent = "Canal de conversa iniciado. Estou à disposição, senhor.";

    empty.append(label, paragraph);
    chatMessages.append(empty);
    return;
  }

  for (const item of history) {
    const message = document.createElement("article");
    message.className = `chat-message ${item.role}`;

    const text = document.createElement("div");
    text.className = "chat-message-text";
    text.textContent = item.content;
    message.append(text);

    if (item.role === "assistant") {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "chat-copy";
      copy.textContent = "COPIAR";

      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(item.content);
          copy.textContent = "COPIADO";
        } catch {
          copy.textContent = "INDISPONÍVEL";
        }

        setTimeout(() => {
          copy.textContent = "COPIAR";
        }, 1500);
      });

      message.append(copy);
    }

    chatMessages.append(message);
  }

  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function addToHistory(role, content) {
  history.push({ role, content });
  history = history.slice(-30);
  saveHistory(history);
  renderChatHistory();
}

document.querySelector("#export-chat-history")?.addEventListener("click", () => {
  const backup = JSON.stringify(history, null, 2);
  const blob = new Blob([backup], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `jarvis-historico-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
core.addEventListener("click", () => { toggleListen(); });
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = commandInput.value;
  commandInput.value = "";
  handle(text);
});
chatForm?.addEventListener("submit", (event) => {
  event.preventDefault();

  const text = chatInput.value.trim();
  if (!text || busy) return;

  chatInput.value = "";
  handle(text);
});
document.querySelector("#faces").addEventListener("click", (event) => {
  const face = event.target?.dataset?.face;
  if (!face) return;
  document.body.dataset.face = face;
  if (face === "chat") renderChatHistory();
  for (const button of document.querySelectorAll("#faces button")) {
    button.setAttribute("aria-pressed", button.dataset.face === face ? "true" : "false");
  }
});
document.querySelector("#chips").addEventListener("click", (event) => {
  const command = event.target?.dataset?.cmd;
  if (command) handle(command);
});
document.querySelector("#app-grid")?.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-app]");
  const app = button?.dataset.app;

  if (app) {
    handle("abrir " + app);
  }
});

document.querySelector("#settings-btn").addEventListener("click", () => {
  fillSettings();
  settingsEl.classList.remove("hidden");
});
document.querySelector("#settings-close").addEventListener("click", () => settingsEl.classList.add("hidden"));
document.querySelector("#voice-rate").addEventListener("input", (event) => {
  document.querySelector("#rate-value").textContent = formatSlider(event.target.value);
  markVoiceProfile(event.target.value, document.querySelector("#voice-pitch").value);
});
document.querySelector("#voice-pitch").addEventListener("input", (event) => {
  document.querySelector("#pitch-value").textContent = formatSlider(event.target.value);
  markVoiceProfile(document.querySelector("#voice-rate").value, event.target.value);
});
document.querySelector("#voice-profiles").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  document.querySelector("#voice-rate").value = button.dataset.rate;
  document.querySelector("#voice-pitch").value = button.dataset.pitch;
  document.querySelector("#rate-value").textContent = formatSlider(button.dataset.rate);
  document.querySelector("#pitch-value").textContent = formatSlider(button.dataset.pitch);
  markVoiceProfile(button.dataset.rate, button.dataset.pitch);
});
document.querySelector("#voice-preview").addEventListener("click", () => {
  voice.unlock();
  voice.speak("Pois não. Sistemas online e à sua disposição.", voiceDraft()).catch((error) => {
    if (error?.name === "AbortError") return;
    statusEl.textContent = error.message || "A voz falhou.";
  });
});
document.querySelector("#settings-form").addEventListener("submit", (event) => {
  event.preventDefault();
  settings = {
    userName: document.querySelector("#user-name").value.trim(),
    voice: document.querySelector("#voice-on").checked,
    voiceURI: document.querySelector("#voice-uri").value,
    rate: Number(document.querySelector("#voice-rate").value),
    pitch: Number(document.querySelector("#voice-pitch").value),
    apiBase: document.querySelector("#api-base").value.trim() || DEFAULTS.apiBase,
    apiKey: document.querySelector("#api-key").value.trim(),
    textModel: document.querySelector("#text-model").value.trim() || DEFAULTS.textModel,
    whisperModel: document.querySelector("#whisper-model").value.trim() || DEFAULTS.whisperModel,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  settingsEl.classList.add("hidden");
  say("Configuração salva.");
});
document.querySelector("#flashlight-off").addEventListener("click", () => host.setFlashlight(false));
document.querySelector("#camera-off").addEventListener("click", () => host.setCamera(false));

const appControl = document.querySelector("#app-control");
const appControlToggle = document.querySelector("#app-control-toggle");

appControlToggle?.addEventListener("click", () => {
  const collapsed = appControl.classList.toggle("collapsed");

  appControlToggle.textContent = collapsed
    ? "+ ABRIR APP CONTROL"
    : "− RECOLHER APP CONTROL";

  appControlToggle.setAttribute("aria-expanded", String(!collapsed));
});

// ROTINAS INTELIGENTES
window.addEventListener("jarvis:set-routine", (event) => {
  const routine = event.detail?.routine;
  const validRoutines = ["normal", "focus", "night"];

  if (!validRoutines.includes(routine)) return;

  if (routine === "normal") {
    delete document.body.dataset.routine;
  } else {
    document.body.dataset.routine = routine;
  }

  const labels = {
    normal: "Modo normal ativado.",
    focus: "Modo foco ativado.",
    night: "Modo noturno ativado."
  };

  statusEl.textContent = labels[routine].toUpperCase();
});
createMediaCenter();

clock();
window.setInterval(clock, 250);
window.speechSynthesis?.addEventListener?.("voiceschanged", () => {
  if (!settingsEl.classList.contains("hidden")) fillVoiceList();
});
window.speechSynthesis?.getVoices();
showInstallHint();

const boot = ["NÚCLEO LOCAL", "HUD ATIVO", "CANAL DE VOZ", "SISTEMA ONLINE"];
boot.forEach((line, index) => {
  window.setTimeout(() => {
    statusEl.textContent = line;
    if (index === boot.length - 1) {
      setMode("idle");
      const name = settings.userName ? `, ${settings.userName}` : "";
      replyEl.textContent = `Online${name}. Toque o núcleo ou digite um comando.`;
    }
  }, 350 * index);
});



