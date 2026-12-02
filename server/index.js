import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { encode, decode } from "@msgpack/msgpack";

const PORT = Number(process.env.PORT || 3001);

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const DIST_DIR = resolve(ROOT_DIR, "../dist");


const GROQ_URL = "https://api.groq.com/openai/v1";

async function proxyGroq(req, res, endpoint) {
  if (!process.env.GROQ_API_KEY) {
    return sendJson(res, 503, { error: "Groq n?o configurada no servidor." });
  }

  try {
    const chunks = [];

    for await (const chunk of req) {
      chunks.push(chunk);

      if (chunks.reduce((total, item) => total + item.length, 0) > 15 * 1024 * 1024) {
        return sendJson(res, 413, { error: "Requisi??o muito grande." });
      }
    }

    const headers = {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
    };

    const contentType = req.headers["content-type"];
    if (contentType) headers["Content-Type"] = contentType;

    const response = await fetch(`${GROQ_URL}/${endpoint}`, {
      method: "POST",
      headers,
      body: Buffer.concat(chunks),
      signal: AbortSignal.timeout(120000),
    });

    res.writeHead(response.status, {
      "Content-Type": response.headers.get("content-type") || "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });

    if (!response.body) return res.end();

    for await (const chunk of response.body) {
      if (!res.write(chunk)) {
        await new Promise(resolve => res.once("drain", resolve));
      }
    }

    res.end();
  } catch (error) {
    console.error("Groq proxy error:", error.message);

    if (!res.headersSent) {
      return sendJson(res, 502, { error: "Falha na comunica??o com a Groq." });
    }

    res.destroy();
  }
}

const PIPER_URL = "http://127.0.0.1:5001/synthesize";
const FISH_URL = "https://api.fish.audio/v1/tts";

function sendJson(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk.toString("utf8");

      if (body.length > 100000) {
        reject(new Error("Request too large."));
        req.destroy();
      }
    });

    req.on("end", () => {
      try {
        body = body.replace(/^\uFEFF/, "").trim();
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error(`Invalid JSON: ${error.message}`));
      }
    });

    req.on("error", reject);
  });
}

async function generatePiper(text) {
  const response = await fetch(PIPER_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

  if (!response.ok) {
    throw new Error("Piper unavailable.");
  }

  return Buffer.from(await response.arrayBuffer());
}

async function generateFish(text) {
  const response = await fetch(FISH_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.FISH_API_KEY}`,
      "Content-Type": "application/json",
      model: "s2.1-pro-free",
    },
    body: JSON.stringify({
      text,
      reference_id: process.env.FISH_VOICE_ID,
      format: "mp3",
    }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Fish Audio HTTP ${response.status}: ${error}`);
  }

  return Buffer.from(await response.arrayBuffer());
}


async function streamFish(text, res) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket("wss://api.fish.audio/v1/tts/live", {
      headers: {
        Authorization: `Bearer ${process.env.FISH_API_KEY}`,
        model: "s2.1-pro-free",
      },
    });

    let started = false;
    let finished = false;

    ws.on("open", () => {
      ws.send(encode({
        event: "start",
        request: {
          text: "",
          reference_id: process.env.FISH_VOICE_ID,
          format: "mp3",
        },
      }));

      ws.send(encode({
        event: "text",
        text,
      }));

      ws.send(encode({ event: "stop" }));
    });

    ws.on("message", (data) => {
      try {
        const message = decode(data);

        if (message.event === "audio" && message.audio) {
          if (!started) {
            started = true;
            res.writeHead(200, {
              "Content-Type": "audio/mpeg",
              "Cache-Control": "no-store",
              "Access-Control-Allow-Origin": "*",
            });
          }

          res.write(Buffer.from(message.audio));
        }

        if (message.event === "finish") {
          finished = true;
          res.end();
          ws.close();
          resolve();
        }
      } catch (error) {
        if (started) res.destroy(error);
        else reject(error);
      }
    });

    ws.on("error", (error) => {
      if (started) res.destroy(error);
      else reject(error);
    });

    ws.on("close", () => {
      if (!finished) {
        if (started) res.end();
        else reject(new Error("Fish streaming connection closed."));
      }
    });
  });
}

async function streamFishWithTimestamps(text, res) {
  const response = await fetch(
    "https://api.fish.audio/v1/tts/stream/with-timestamp",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.FISH_API_KEY}`,
        "Content-Type": "application/json",
        model: "s2.1-pro-free",
      },
      body: JSON.stringify({
        text,
        reference_id: process.env.FISH_VOICE_ID,
        format: "mp3",
      }),
      signal: AbortSignal.timeout(60000),
    }
  );

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Fish Audio timestamps HTTP ${response.status}: ${error}`);
  }

  if (!response.body) {
    throw new Error("Fish Audio returned an empty stream.");
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    "Access-Control-Allow-Origin": "*",
    "X-Accel-Buffering": "no",
  });

  for await (const chunk of response.body) {
    if (res.destroyed) break;
    res.write(chunk);
  }

  if (!res.destroyed) {
    res.end();
  }
}

// Pesquisa de vídeos no YouTube
async function searchYouTube(query) {
  if (!process.env.YOUTUBE_API_KEY) {
    throw new Error("YouTube API não configurada.");
  }

  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.searchParams.set("part", "snippet");
  url.searchParams.set("type", "video");
  url.searchParams.set("maxResults", "10");
  url.searchParams.set("q", query);
  url.searchParams.set("key", process.env.YOUTUBE_API_KEY);

  const response = await fetch(url, {
    signal: AbortSignal.timeout(15000),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error?.message || "Falha na pesquisa do YouTube.");
  }

  return (data.items || []).map((item) => ({
    videoId: item.id.videoId,
    title: item.snippet.title,
    channelTitle: item.snippet.channelTitle,
    thumbnail: item.snippet.thumbnails?.medium?.url || "",
  }));
}
const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    return res.end();
  }

  const path = new URL(req.url, `http://localhost:${PORT}`).pathname;

  if (req.method === "GET" && path === "/api/youtube/search") {
    const query = new URL(req.url, `http://localhost:${PORT}`).searchParams.get("q")?.trim();

    if (!query) {
      return sendJson(res, 400, { error: "Informe o que deseja pesquisar." });
    }

    if (query.length > 150) {
      return sendJson(res, 400, { error: "Pesquisa muito longa." });
    }

    try {
      const videos = await searchYouTube(query);
      return sendJson(res, 200, { results: videos });
    } catch (error) {
      console.error("YouTube search error:", error.message);
      return sendJson(res, 502, { error: error.message });
    }
  }
  if (req.method === "GET" && path === "/api/health") {
    return sendJson(res, 200, {
      status: "online",
      assistant: "JARVIS",
      voice: "Fish Audio with Piper fallback",
    });
  }

  if (req.method === "POST" && path === "/api/tts-stream") {
    try {
      const body = await readBody(req);
      const text = String(body.text || "").trim();

      if (!text) {
        return sendJson(res, 400, { error: "No text provided." });
      }

      if (text.length > 5000) {
        return sendJson(res, 400, { error: "Text exceeds 5000 characters." });
      }

      if (!process.env.FISH_API_KEY || !process.env.FISH_VOICE_ID) {
        return sendJson(res, 503, { error: "Fish Audio is not configured." });
      }

      await streamFish(text, res);
      console.log("Voice streamed by Fish Audio.");
      return;
    } catch (error) {
      console.error("Streaming TTS error:", error.message);

      if (!res.headersSent) {
        return sendJson(res, 502, { error: "Could not stream audio." });
      }

      res.destroy();
      return;
    }
  }
  if (req.method === "POST" && path === "/api/tts-stream-timed") {
    try {
      const body = await readBody(req);
      const text = String(body.text || "").trim();

      if (!text) {
        return sendJson(res, 400, { error: "No text provided." });
      }

      if (text.length > 5000) {
        return sendJson(res, 400, {
          error: "Text exceeds 5000 characters.",
        });
      }

      if (!process.env.FISH_API_KEY || !process.env.FISH_VOICE_ID) {
        return sendJson(res, 503, {
          error: "Fish Audio is not configured.",
        });
      }

      await streamFishWithTimestamps(text, res);
      console.log("Timestamped voice streamed by Fish Audio.");
      return;
    } catch (error) {
      console.error("Timestamped streaming error:", error.message);

      if (!res.headersSent) {
        return sendJson(res, 502, {
          error: "Could not stream timestamped audio.",
        });
      }

      res.destroy();
      return;
    }
  }
  if (req.method === "POST" && path === "/api/tts") {
    try {
      const body = await readBody(req);
      const text = String(body.text || "").trim();

      if (!text) {
        return sendJson(res, 400, {
          error: "No text provided.",
        });
      }

      if (text.length > 5000) {
        return sendJson(res, 400, {
          error: "Text exceeds 5000 characters.",
        });
      }

      let audio;
      let contentType;

      if (process.env.FISH_API_KEY && process.env.FISH_VOICE_ID) {
        try {
          audio = await generateFish(text);
          contentType = "audio/mpeg";
          console.log("Voice generated by Fish Audio.");
        } catch (error) {
          console.error("Fish Audio failed:", error.message);
        }
      }

      if (!audio) {
        try {
          audio = await generatePiper(text);
          contentType = "audio/wav";
          console.log("Voice generated by Piper fallback.");
        } catch (error) {
          console.error("Piper failed:", error.message);

          return sendJson(res, 502, {
            error: "Neither Fish Audio nor Piper could generate audio.",
          });
        }
      }

      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": audio.length,
        "Access-Control-Allow-Origin": "*",
      });

      return res.end(audio);
    } catch (error) {
      console.error("TTS error:", error.message);

      return sendJson(res, 500, {
        error: "Could not generate audio.",
      });
    }
  }


  if (req.method === "POST" && path === "/api/groq/chat/completions") {
    return proxyGroq(req, res, "chat/completions");
  }

  if (req.method === "POST" && path === "/api/groq/audio/transcriptions") {
    return proxyGroq(req, res, "audio/transcriptions");
  }

  if (path === "/api" || path.startsWith("/api/")) {
    return sendJson(res, 404, {
      error: "Route not found.",
    });
  }

  if (req.method === "GET" || req.method === "HEAD") {
    let relativePath;

    try {
      relativePath = decodeURIComponent(
        path === "/" ? "/index.html" : path
      );
    } catch {
      return sendJson(res, 400, { error: "Invalid path." });
    }

    let filePath = resolve(DIST_DIR, `.${relativePath}`);

    if (
      filePath !== DIST_DIR &&
      !filePath.startsWith(DIST_DIR + sep)
    ) {
      return sendJson(res, 403, { error: "Forbidden." });
    }

    let file;

    try {
      file = await readFile(filePath);
    } catch (error) {
      if (!extname(relativePath)) {
        filePath = resolve(DIST_DIR, "index.html");

        try {
          file = await readFile(filePath);
        } catch {
          return sendJson(res, 404, { error: "Build not found." });
        }
      } else {
        return sendJson(res, 404, { error: "File not found." });
      }
    }

    const types = {
      ".html": "text/html; charset=utf-8",
      ".js": "text/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".json": "application/json; charset=utf-8",
      ".webmanifest": "application/manifest+json",
      ".png": "image/png",
      ".svg": "image/svg+xml",
      ".ico": "image/x-icon",
      ".woff": "font/woff",
      ".woff2": "font/woff2",
    };

    res.writeHead(200, {
      "Content-Type": types[extname(filePath)] || "application/octet-stream",
      "Cache-Control": filePath.endsWith("index.html")
        ? "no-cache"
        : "public, max-age=3600",
    });

    return req.method === "HEAD" ? res.end() : res.end(file);
  }

  return sendJson(res, 404, {
    error: "Route not found.",
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`JARVIS API listening on port ${PORT}`);
});








