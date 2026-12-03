import { calculate } from "./brain.js";

const SITES = {
  youtube: "https://www.youtube.com",
  whatsapp: "https://wa.me/",
  spotify: "https://open.spotify.com",
  instagram: "https://www.instagram.com",
  google: "https://www.google.com",
  netflix: "https://www.netflix.com",
  chrome: "https://www.google.com/chrome/",
  chorme: "https://www.google.com/chrome/",
  xbox: "https://www.xbox.com/",
  tiktok: "https://www.tiktok.com",
  gmail: "https://mail.google.com",
  twitter: "https://x.com",
  mapas: "https://maps.apple.com",
  mapa: "https://maps.apple.com",
};

const WEATHER = new Map([
  [0, "cÃ©u limpo"],
  [1, "quase limpo"],
  [2, "parcialmente nublado"],
  [3, "nublado"],
  [45, "neblina"],
  [48, "neblina"],
  [51, "garoa"],
  [53, "garoa"],
  [55, "garoa forte"],
  [61, "chuva"],
  [63, "chuva moderada"],
  [65, "chuva forte"],
  [71, "neve"],
  [80, "pancadas de chuva"],
  [81, "pancadas de chuva"],
  [82, "pancadas fortes"],
  [95, "trovoada"],
  [96, "trovoada"],
  [99, "trovoada forte"],
]);

function cleanTarget(target) {
  return String(target || "")
    .trim()
    .replace(/^(o|a|os|as|um|uma)\s+/i, "")
    .replace(/[?.!]+$/g, "")
    .trim();
}

function normalizeWebUrl(target) {
  const value = String(target || "").trim();

  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
      return url.href;
    } catch {
      return null;
    }
  }

  if (/^(www\.)?([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/[^\s]*)?([?#][^\s]*)?$/i.test(value)) {
    return "https://" + value;
  }

  return null;
}

function openLink(url) {
  if (/^(tel:|sms:|mailto:)/i.test(url)) {
    window.location.href = url;
    return;
  }

  window.open(url, "_blank", "noopener,noreferrer");
}

function formatDuration(seconds) {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600;
    return hours === 1 ? "1 hora" : `${hours} horas`;
  }
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
  }
  return seconds === 1 ? "1 segundo" : `${seconds} segundos`;
}

export async function perform(intent, host) {
  const args = intent.args || {};
  switch (intent.action) {
    case "set_routine": {
      const routine = String(args.routine || "").toLowerCase();
      const validRoutines = ["normal", "focus", "night"];

      if (!validRoutines.includes(routine)) {
        return { say: "Não reconheci essa rotina." };
      }

      window.dispatchEvent(new CustomEvent("jarvis:set-routine", {
        detail: { routine },
      }));

      const messages = {
        normal: "Modo normal ativado.",
        focus: "Modo foco ativado.",
        night: "Modo noturno ativado.",
      };

      return { say: messages[routine] };
    }    case "media_search": {
      const query = String(args.query || "").trim().slice(0, 150);

      if (!query) {
        return { say: "Qual música ou vídeo deseja reproduzir?" };
      }

      window.dispatchEvent(new CustomEvent("jarvis:play-media", {
        detail: {
          query,
          type: args.type === "video" ? "video" : "music",
        },
      }));

      return { say: `Procurando ${query} no Media Center.` };
    }
    case "time": {
      const say = `SÃ£o ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.`;
      return { say };
    }
    case "date": {
      const say = `Hoje Ã© ${new Date().toLocaleDateString("pt-BR", {
        weekday: "long",
        day: "numeric",
        month: "long",
      })}.`;
      return { say };
    }
    case "weather":
      return { say: await weatherReport() };
    case "calculate": {
      try {
        const value = calculate(args.expression);
        const shown = Number.isInteger(value) ? String(value) : value.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
        return { say: `Dá ${shown}.` };
      } catch (error) {
        return { say: error.message };
      }
    }
    case "flashlight":
      host.setFlashlight(true);
      return { say: "Lanterna de tela ligada. O Safari nÃ£o acende o flash do iPhone." };
    case "flashlight_off":
      host.setFlashlight(false);
      return { say: intent.say || "Lanterna apagada." };
    case "camera":
      await host.setCamera(true);
      return { say: intent.say || "CÃ¢mera aberta." };
    case "camera_off":
      await host.setCamera(false);
      return { say: intent.say || "CÃ¢mera fechada." };
    case "timer": {
      const seconds = Number(args.seconds);
      if (!Number.isFinite(seconds) || seconds <= 0) return { say: "NÃ£o entendi o tempo." };
      host.startTimer(seconds);
      return { say: `Marquei ${formatDuration(Math.round(seconds))}.` };
    }
    case "call": {
      const number = String(args.number || "").replace(/[^\d+]/g, "");
      if (number.length < 3) return { say: "NÃºmero incompleto." };
      openLink(`tel:${number}`);
      return { say: intent.say || `Ligando para ${number}.` };
    }
    case "sms": {
      const number = String(args.number || "").replace(/[^\d+]/g, "");
      if (number.length < 3) return { say: "NÃºmero incompleto." };
      const body = String(args.body || "").slice(0, 300);
      openLink(`sms:${number}${body ? `&body=${encodeURIComponent(body)}` : ""}`);
      return { say: intent.say || "Abrindo o Mensagens. Confirme o envio." };
    }
    case "maps": {
      const query = String(args.query || "").trim().slice(0, 160);
      if (!query) return { say: "Para onde?" };
      openLink(`https://maps.apple.com/?q=${encodeURIComponent(query)}`);
      return { say: intent.say || `Abrindo o mapa de ${query}.` };
    }
    case "search": {
      const query = String(args.query || "").trim().slice(0, 180);
      if (!query) return { say: "O que pesquiso?" };
      openLink(`https://www.google.com/search?q=${encodeURIComponent(query)}`);
      return { say: intent.say || `Pesquisando ${query}.` };
    }
    case "open": {
      const target = cleanTarget(args.target);
      const directUrl = normalizeWebUrl(target);
      if (directUrl) {
        openLink(directUrl);
        return { say: "Abrindo o link." };
      }
      const key = target.toLowerCase();
      const url = SITES[key];
      if (!url) {
        return { say: "Consigo abrir YouTube, WhatsApp, Spotify, Instagram, Netflix, Gmail, mapas ou um link." };
      }
      openLink(url);
      return { say: `Abrindo ${target}.` };
    }
    case "copy": {
      const text = String(args.text || host.lastReply || "").trim();
      if (!text) return { say: "Nada para copiar." };
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return { say: "NÃ£o consegui copiar daqui. Segure o texto e copie." };
      }
      return { say: "Copiado." };
    }
    default:
      return { say: intent.say || "Pronto." };
  }
}

async function weatherReport() {
  const position = await new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("Este navegador nÃ£o entrega a localizaÃ§Ã£o."));
      return;
    }
    navigator.geolocation.getCurrentPosition(resolve, reject, {
      enableHighAccuracy: false,
      timeout: 10000,
      maximumAge: 300000,
    });
  }).catch((error) => {
    if (error.code === 1) throw new Error("Preciso da sua localizaÃ§Ã£o para o clima. Permita o acesso e peÃ§a de novo.");
    throw new Error("NÃ£o consegui a localizaÃ§Ã£o agora.");
  });

  const { latitude, longitude } = position.coords;
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", latitude.toFixed(4));
  url.searchParams.set("longitude", longitude.toFixed(4));
  url.searchParams.set("current", "temperature_2m,apparent_temperature,weather_code,wind_speed_10m");
  url.searchParams.set("timezone", "auto");
  const response = await fetch(url);
  if (!response.ok) throw new Error("O serviÃ§o de clima nÃ£o respondeu.");
  const data = await response.json();
  const current = data.current;
  const sky = WEATHER.get(current.weather_code) || "tempo instÃ¡vel";
  const temp = Math.round(current.temperature_2m);
  const feels = Math.round(current.apparent_temperature);
  return `Agora faz ${temp} graus, sensaÃ§Ã£o de ${feels}, ${sky}.`;
}



