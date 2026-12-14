const express = require("express");
const { keysConfig, getAvailableProviders } = require("./pankaj");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 7860;

// सर्वर चालू है या नहीं, यह जाँचने के लिए रूट
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    server: "atul-ai-server",
    providersConfigured: getAvailableProviders()
  });
});

// किस-किस प्लेटफ़ॉर्म की Key सुरक्षित रूप से जुड़ी है, उसकी स्थिति देखने का रूट
app.get("/api/keys-status", (req, res) => {
  res.json({
    replicateReady: Boolean(keysConfig.replicate),
    falReady: Boolean(keysConfig.fal),
    poeReady: Boolean(keysConfig.poe),
    openaiReady: Boolean(keysConfig.openai)
  });
});

// भविष्य में यहाँ से Replicate, Fal.ai, Poe AI और OpenAI को सुरक्षित कॉल किया जा सकता है
app.post("/api/generate", async (req, res) => {
  const { provider = "openai", prompt = "" } = req.body || {};

  if (!prompt.trim()) {
    return res.status(400).json({ error: "Prompt आवश्यक है।" });
  }

  const keyMap = {
    replicate: keysConfig.replicate,
    fal: keysConfig.fal,
    poe: keysConfig.poe,
    openai: keysConfig.openai
  };

  if (!keyMap[provider]) {
    return res.status(400).json({
      error: `${provider} की Key अभी Environment Variables / Secrets में सेट नहीं है।`
    });
  }

  res.json({
    ok: true,
    provider,
    message: `${provider} के लिए अनुरोध प्राप्त हुआ (Key सुरक्षित रूप से लोड है)।`,
    prompt
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
// --- सुरक्षित फ़ॉलबैक और नाम/URL/रिस्पॉन्स हैंडलर (फाइल के अंत में जोड़ें) ---
const fallbackEnvKeys = [
  "API_KEY",
  "AI_API_KEY",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "REPLICATE_API_TOKEN",
  "FAL_KEY"
];

function resolveFallbackKey() {
  for (const keyName of fallbackEnvKeys) {
    const val = process.env[keyName];
    if (typeof val === "string" && val.trim().length > 0) {
      return { name: keyName, value: val.trim() };
    }
  }
  return { name: null, value: null };
}

function extractMediaUrl(payload) {
  if (!payload) return null;
  if (typeof payload === "string" && payload.startsWith("http")) return payload;

  const candidates = [
    payload.url,
    payload.videoUrl,
    payload.video_url,
    payload.imageUrl,
    payload.image_url,
    payload.outputUrl,
    payload.output_url,
    payload.data && payload.data.url,
    payload.data && payload.data.videoUrl,
    payload.data && payload.data.imageUrl,
    Array.isArray(payload.output) ? payload.output[0] : null,
    Array.isArray(payload.images) && payload.images[0] ? payload.images[0].url || payload.images[0] : null
  ];

  for (const item of candidates) {
    if (typeof item === "string" && item.trim().length > 0) {
      return item.trim();
    }
  }
  return null;
}

if (typeof app !== "undefined" && typeof app.use === "function") {
  // यदि ऊपर किसी रूट में रिस्पॉन्स के अंदर लिंक अलग नाम से आया हो, तो उसे एकरूप करना
  app.use((req, res, next) => {
    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (body && typeof body === "object") {
        const foundUrl = extractMediaUrl(body);
        if (foundUrl) {
          if (!body.url) body.url = foundUrl;
          if (!body.videoUrl) body.videoUrl = foundUrl;
          if (!body.imageUrl) body.imageUrl = foundUrl;
        }
      }
      return originalJson(body);
    };
    next();
  });

  // यदि /api/fallback-status देखना चाहें कि कौन-सी Key उपलब्ध है
  app.get("/api/fallback-status", (req, res) => {
    const activeKey = resolveFallbackKey();
    res.json({
      ok: true,
      detectedKeyName: activeKey.name || "none",
      hasKey: Boolean(activeKey.value),
      candidateUrls: [
        process.env.PRIMARY_SERVER_URL,
        process.env.SECONDARY_SERVER_URL,
        "https://atul-ai-server.onrender.com"
      ].filter(Boolean)
    });
  });

  // यदि कोई रूट ऊपर मैच न हो, तो साफ़ और सुरक्षित JSON जवाब देना
  app.use((err, req, res, next) => {
    const message = (err && err.message) || "Server error";
    const isQuota =
      message.toLowerCase().includes("usage_exceeded") ||
      message.toLowerCase().includes("quota") ||
      message.toLowerCase().includes("limit");

    res.status(isQuota ? 429 : 500).json({
      error: isQuota ? "usage_exceeded" : "server_fallback_error",
      message: isQuota
        ? "इस्तेमाल की सीमा पूरी हो गई है (usage_exceeded)।"
        : message
    });
  });
      }
