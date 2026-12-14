import express from "express";
import cors from "cors";

const app = express();
const PORT = Number(process.env.PORT) || 10000;

app.use(cors({ origin: "*", methods: ["GET", "POST", "OPTIONS"] }));
app.use(express.json({ limit: "25mb" }));

// संभावित API Keys की सूची (4-की पेयर व अन्य संभावित नाम)
const ALL_CANDIDATE_KEY_NAMES = [
  "IMAGE_API_KEY",
  "AI_IMAGE_KEY",
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "REPLICATE_API_TOKEN",
  "FAL_KEY",
  "POE_API_KEY",
  "VIDEO_API_KEY",
  "AI_VIDEO_KEY",
  "AI_API_KEY",
  "API_KEY",
  "NETLIFY_AI_GATEWAY_KEY"
];

const FOUR_PAIR_KEY_NAMES = [
  "REPLICATE_API_TOKEN",
  "FAL_KEY",
  "POE_API_KEY",
  "OPENAI_API_KEY"
];

const IMAGE_KEY_NAMES = [
  "IMAGE_API_KEY",
  "AI_IMAGE_KEY",
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "FAL_KEY",
  "REPLICATE_API_TOKEN",
  "POE_API_KEY",
  "AI_API_KEY",
  "API_KEY",
  "NETLIFY_AI_GATEWAY_KEY"
];

const VIDEO_KEY_NAMES = [
  "VIDEO_API_KEY",
  "REPLICATE_API_TOKEN",
  "FAL_KEY",
  "POE_API_KEY",
  "OPENAI_API_KEY",
  "AI_VIDEO_KEY"
];

// छोटी-मोटी गड़बड़ अपने आप सुधारने वाले हेल्पर (Self-healing helpers)
function cleanString(val) {
  if (typeof val !== "string") return "";
  return val.trim().replace(/^["']+|["']+$/g, "");
}

function normalizeUrl(rawUrl) {
  const cleaned = cleanString(rawUrl);
  if (!cleaned) return "";
  if (/^https?:\/\//i.test(cleaned)) {
    return cleaned.replace(/([^:]\/)\/+/g, "$1");
  }
  return `https://${cleaned}`.replace(/([^:]\/)\/+/g, "$1");
}

function uniqueItems(arr) {
  return [...new Set(arr.filter(Boolean))];
}

function collectKeys(keyNames) {
  const list = [];
  for (const name of keyNames) {
    const val = cleanString(process.env[name]);
    if (val.length > 0) {
      list.push({ name, value: val });
    }
  }
  return list;
}

function isQuotaOrRateError(errLike) {
  const text = (
    typeof errLike === "string"
      ? errLike
      : errLike?.message || errLike?.error || JSON.stringify(errLike || "")
  ).toLowerCase();

  return (
    text.includes("usage_exceeded") ||
    text.includes("quota") ||
    text.includes("rate limit") ||
    text.includes("exceeded") ||
    text.includes("insufficient") ||
    text.includes("429")
  );
}

function extractMediaUrl(data, depth = 0) {
  if (!data || depth > 5) return null;

  if (typeof data === "string") {
    const trimmed = cleanString(data);
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      return trimmed;
    }
    if (trimmed.startsWith("data:image/") || trimmed.startsWith("data:video/")) {
      return trimmed;
    }
    return null;
  }

  if (Array.isArray(data)) {
    for (const item of data) {
      const found = extractMediaUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }

  if (typeof data === "object") {
    const priorityKeys = [
      "url",
      "videoUrl",
      "video_url",
      "imageUrl",
      "image_url",
      "outputUrl",
      "output_url",
      "download_url",
      "uri",
      "src",
      "output",
      "images",
      "videos",
      "result",
      "data"
    ];

    for (const key of priorityKeys) {
      if (key in data) {
        const found = extractMediaUrl(data[key], depth + 1);
        if (found) return found;
      }
    }

    for (const val of Object.values(data)) {
      const found = extractMediaUrl(val, depth + 1);
      if (found) return found;
    }
  }

  return null;
}

// कई संभावित URLs और Keys पर बारी-बारी कोशिश (Auto-fallback)
async function tryEndpointsWithKeys({ endpoints, keys, payloadBuilder, mediaType }) {
  const cleanEndpoints = uniqueItems(endpoints.map(normalizeUrl));
  if (cleanEndpoints.length === 0) {
    return {
      ok: false,
      status: 501,
      error: `${mediaType}_provider_not_configured`,
      message: `सर्वर पर ${mediaType === "image" ? "इमेज" : "वीडियो"} एंडपॉइंट URL सेट नहीं है।`
    };
  }

  if (!keys || keys.length === 0) {
    return {
      ok: false,
      status: 503,
      error: `${mediaType}_key_missing`,
      message: `सर्वर पर ${mediaType === "image" ? "इमेज" : "वीडियो"} API Key सेट नहीं है।`
    };
  }

  let lastFailure = null;

  for (const endpoint of cleanEndpoints) {
    for (const keyObj of keys) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 35000);

      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${keyObj.value}`,
            "x-api-key": keyObj.value
          },
          body: JSON.stringify(payloadBuilder(keyObj)),
          signal: controller.signal
        });

        clearTimeout(timeoutId);

        const rawText = await response.text();
        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = { raw: rawText };
        }

        const quotaHit =
          response.status === 429 ||
          isQuotaOrRateError(rawText) ||
          isQuotaOrRateError(parsed);

        if (response.ok && !quotaHit) {
          const mediaUrl = extractMediaUrl(parsed);
          if (mediaUrl) {
            return {
              ok: true,
              url: mediaUrl,
              usedKey: keyObj.name,
              usedEndpoint: endpoint
            };
          }
          lastFailure = {
            status: 502,
            error: `missing_${mediaType}_url`,
            message: "सेवा से जवाब मिला, लेकिन मीडिया लिंक नहीं मिल पाया।"
          };
          continue;
        }

        lastFailure = {
          status: quotaHit ? 429 : response.status || 500,
          error: quotaHit ? "usage_exceeded" : `${mediaType}_generation_failed`,
          message: quotaHit
            ? "इस्तेमाल की सीमा (usage_exceeded) पूरी हो गई है; अगली Key/सेवा आज़माई जा रही है।"
            : parsed?.message || parsed?.error || "मीडिया बनाने में समस्या आई।"
        };

        // अगर कोटा या सर्वर/ऑथ एरर है तो अगली Key या URL पर जाएं
        continue;
      } catch (err) {
        clearTimeout(timeoutId);
        const quotaHit = isQuotaOrRateError(err);
        lastFailure = {
          status: quotaHit ? 429 : 500,
          error: quotaHit ? "usage_exceeded" : "network_or_timeout_error",
          message:
            err?.name === "AbortError"
              ? "सेवा से जवाब आने में समय अधिक लगा, अगली कोशिश की जा रही है।"
              : err?.message || "नेटवर्क या सर्वर में अस्थायी त्रुटि आई।"
        };
      }
    }
  }

  return {
    ok: false,
    ...(lastFailure || {
      status: 500,
      error: "all_providers_failed",
      message: "सभी उपलब्ध Keys और URLs आज़माने के बाद भी काम पूरा नहीं हो सका।"
    })
  };
}

// रूट्स
app.get("/", (req, res) => {
  res.json({
    ok: true,
    service: "atul-ai-server",
    status: "running",
    selfHealing: true
  });
});

app.get("/api/status", (req, res) => {
  const allKeys = collectKeys(ALL_CANDIDATE_KEY_NAMES);
  const fourPairKeys = collectKeys(FOUR_PAIR_KEY_NAMES);
  const imgKeys = collectKeys(IMAGE_KEY_NAMES);
  const vidKeys = collectKeys(VIDEO_KEY_NAMES);

  res.json({
    ok: true,
    totalKeysDetected: allKeys.length,
    detectedKeyNames: allKeys.map((k) => k.name),
    fourPairDetectedCount: fourPairKeys.length,
    fourPairKeyNames: fourPairKeys.map((k) => k.name),
    imageKeyConfigured: imgKeys.length > 0,
    imageKeyNames: imgKeys.map((k) => k.name),
    videoKeyConfigured: vidKeys.length > 0,
    videoKeyNames: vidKeys.map((k) => k.name),
    imageEndpointsCount: uniqueItems(
      [process.env.IMAGE_API_URL, process.env.SECONDARY_IMAGE_API_URL].map(normalizeUrl)
    ).length,
    videoEndpointsCount: uniqueItems(
      [process.env.VIDEO_API_URL, process.env.SECONDARY_VIDEO_API_URL].map(normalizeUrl)
    ).length
  });
});

async function handleImageGenerate(req, res) {
  try {
    const rawPrompt =
      req.body?.prompt || req.body?.text || req.body?.query || req.body?.input || "";
    const prompt = cleanString(String(rawPrompt));

    if (!prompt) {
      return res.status(400).json({
        error: "missing_prompt",
        message: "कृपया फोटो बनाने के लिए prompt लिखें।"
      });
    }

    const endpoints = [
      process.env.IMAGE_API_URL,
      process.env.SECONDARY_IMAGE_API_URL
    ];
    const keys = collectKeys(IMAGE_KEY_NAMES);

    const result = await tryEndpointsWithKeys({
      endpoints,
      keys,
      mediaType: "image",
      payloadBuilder: () => ({
        prompt,
        input: { prompt }
      })
    });

    if (!result.ok) {
      return res.status(result.status || 500).json({
        error: result.error,
        message: result.message
      });
    }

    return res.json({
      ok: true,
      url: result.url,
      imageUrl: result.url,
      usedKey: result.usedKey
    });
  } catch (err) {
    const quotaHit = isQuotaOrRateError(err);
    return res.status(quotaHit ? 429 : 500).json({
      error: quotaHit ? "usage_exceeded" : "server_error",
      message: quotaHit
        ? "इस्तेमाल की सीमा (usage_exceeded) पूरी हो गई है।"
        : err?.message || "सर्वर में त्रुटि आई।"
    });
  }
}

app.post("/api/generate-image", handleImageGenerate);
app.post("/api/image", handleImageGenerate);

async function handleVideoGenerate(req, res) {
  try {
    const rawPrompt =
      req.body?.prompt || req.body?.text || req.body?.query || req.body?.input || "";
    const prompt = cleanString(String(rawPrompt));
    const imageUrl = normalizeUrl(req.body?.imageUrl || req.body?.image || "");

    if (!prompt && !imageUrl) {
      return res.status(400).json({
        error: "missing_prompt",
        message: "कृपया वीडियो बनाने के लिए prompt या फोटो लिंक दें।"
      });
    }

    const endpoints = [
      process.env.VIDEO_API_URL,
      process.env.SECONDARY_VIDEO_API_URL
    ];
    const keys = collectKeys(VIDEO_KEY_NAMES);

    const result = await tryEndpointsWithKeys({
      endpoints,
      keys,
      mediaType: "video",
      payloadBuilder: () => ({
        prompt,
        imageUrl: imageUrl || null,
        input: { prompt, imageUrl: imageUrl || null }
      })
    });

    if (!result.ok) {
      return res.status(result.status || 500).json({
        error: result.error,
        message: result.message
      });
    }

    return res.json({
      ok: true,
      url: result.url,
      videoUrl: result.url,
      usedKey: result.usedKey
    });
  } catch (err) {
    const quotaHit = isQuotaOrRateError(err);
    return res.status(quotaHit ? 429 : 500).json({
      error: quotaHit ? "usage_exceeded" : "server_error",
      message: quotaHit
        ? "इस्तेमाल की सीमा (usage_exceeded) पूरी हो गई है।"
        : err?.message || "सर्वर में त्रुटि आई।"
    });
  }
}

app.post("/api/generate", handleVideoGenerate);
app.post("/api/generate-video", handleVideoGenerate);

// अनजान रूट के लिए 404
app.use((req, res) => {
  res.status(404).json({
    error: "not_found",
    message: `यह रूट (${req.method} ${req.originalUrl}) सर्वर पर मौजूद नहीं है।`
  });
});

// ग्लोबल एरर हैंडलर (सर्वर को क्रैश होने से बचाता है)
app.use((err, req, res, next) => {
  const quotaHit = isQuotaOrRateError(err);
  res.status(quotaHit ? 429 : 500).json({
    error: quotaHit ? "usage_exceeded" : "internal_server_error",
    message: quotaHit
      ? "इस्तेमाल की सीमा (usage_exceeded) पूरी हो गई है।"
      : err?.message || "अप्रत्याशित सर्वर त्रुटि।"
  });
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled Rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
});

app.listen(PORT, () => {
  console.log(`atul-ai-server running on port ${PORT}`);
});
