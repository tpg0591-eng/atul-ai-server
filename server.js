import express from "express";
import cors from "cors";

const app = express();
const PORT = process.env.PORT || 10000;

app.use(cors());
app.use(express.json({ limit: "25mb" }));

// संभावित API Key नाम (जो भी Render Environment में मौजूद हो, उसे उठाएगा)
const IMAGE_KEY_NAMES = [
  "IMAGE_API_KEY",
  "AI_IMAGE_KEY",
  "GEMINI_API_KEY",
  "OPENAI_API_KEY",
  "AI_API_KEY",
  "API_KEY",
  "NETLIFY_AI_GATEWAY_KEY"
];

const VIDEO_KEY_NAMES = [
  "VIDEO_API_KEY",
  "REPLICATE_API_TOKEN",
  "FAL_KEY",
  "AI_VIDEO_KEY"
];

function getFirstAvailableKey(keyList) {
  for (const name of keyList) {
    const val = process.env[name];
    if (typeof val === "string" && val.trim().length > 0) {
      return { name, value: val.trim() };
    }
  }
  return { name: null, value: null };
}

function extractMediaUrl(data) {
  if (!data) return null;
  if (typeof data === "string" && data.startsWith("http")) return data.trim();

  const paths = [
    data.url,
    data.videoUrl,
    data.video_url,
    data.imageUrl,
    data.image_url,
    data.outputUrl,
    data.output_url,
    data.data?.url,
    data.data?.videoUrl,
    data.data?.imageUrl,
    Array.isArray(data.output) ? data.output[0] : null,
    Array.isArray(data.images) ? (data.images[0]?.url || data.images[0]) : null
  ];

  for (const item of paths) {
    if (typeof item === "string" && item.trim().length > 0) {
      return item.trim();
    }
  }
  return null;
}

function isQuotaError(errLike) {
  const text = (
    typeof errLike === "string"
      ? errLike
      : errLike?.message || errLike?.error || ""
  ).toLowerCase();

  return (
    text.includes("usage_exceeded") ||
    text.includes("quota") ||
    text.includes("rate limit") ||
    text.includes("exceeded") ||
    text.includes("429")
  );
}

// सर्वर चालू है या नहीं, इसकी जांच के लिए
app.get("/", (req, res) => {
  res.json({
    ok: true,
    service: "atul-ai-server",
    status: "running"
  });
});

// कॉन्फ़िग और उपलब्ध Keys की स्थिति देखने के लिए
app.get("/api/status", (req, res) => {
  const imgKey = getFirstAvailableKey(IMAGE_KEY_NAMES);
  const vidKey = getFirstAvailableKey(VIDEO_KEY_NAMES);

  res.json({
    ok: true,
    imageKeyConfigured: Boolean(imgKey.value),
    imageKeyName: imgKey.name || "none",
    videoKeyConfigured: Boolean(vidKey.value),
    videoKeyName: vidKey.name || "none",
    candidateUrls: [
      process.env.PRIMARY_SERVER_URL,
      process.env.SECONDARY_SERVER_URL,
      "https://atul-ai-server.onrender.com"
    ].filter(Boolean)
  });
});

// इमेज जनरेशन रूट (कई पाथ नामों के लिए एक ही लॉजिक)
async function handleImageGenerate(req, res) {
  try {
    const prompt = (req.body?.prompt || "").trim();
    if (!prompt) {
      return res.status(400).json({
        error: "missing_prompt",
        message: "कृपया फोटो बनाने के लिए prompt लिखें।"
      });
    }

    const imgKey = getFirstAvailableKey(IMAGE_KEY_NAMES);
    if (!imgKey.value) {
      return res.status(503).json({
        error: "image_key_missing",
        message: "सर्वर पर इमेज API Key सेट नहीं है।"
      });
    }

    // यदि कोई बाहरी इमेज एंडपॉइंट URL Environment में दिया गया है तो उसे कॉल करें
    const imageEndpoint = process.env.IMAGE_API_URL;
    if (!imageEndpoint) {
      return res.status(501).json({
        error: "image_provider_not_configured",
        message:
          "सर्वर पर बाहरी इमेज एंडपॉइंट (IMAGE_API_URL) नहीं जुड़ा है। यदि कोटा (usage_exceeded) आ रहा है तो बाहरी सेवा की सीमा पूरी हो चुकी है।"
      });
    }

    const response = await fetch(imageEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${imgKey.value}`
      },
      body: JSON.stringify({ prompt })
    });

    const rawText = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok || isQuotaError(rawText) || isQuotaError(parsed)) {
      const quotaHit = response.status === 429 || isQuotaError(rawText) || isQuotaError(parsed);
      return res.status(quotaHit ? 429 : response.status || 500).json({
        error: quotaHit ? "usage_exceeded" : "image_generation_failed",
        message: quotaHit
          ? "इमेज सेवा की इस्तेमाल सीमा (usage_exceeded) पूरी हो गई है।"
          : parsed?.message || "फोटो बनाने में समस्या आई।"
      });
    }

    const mediaUrl = extractMediaUrl(parsed);
    if (!mediaUrl) {
      return res.status(502).json({
        error: "missing_image_url",
        message: "सर्वर से फोटो का लिंक नहीं मिला।"
      });
    }

    return res.json({
      ok: true,
      url: mediaUrl,
      imageUrl: mediaUrl
    });
  } catch (err) {
    const quotaHit = isQuotaError(err);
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

// वीडियो जनरेशन रूट (/api/generate और /api/generate-video)
async function handleVideoGenerate(req, res) {
  try {
    const prompt = (req.body?.prompt || "").trim();
    if (!prompt) {
      return res.status(400).json({
        error: "missing_prompt",
        message: "कृपया वीडियो बनाने के लिए prompt लिखें।"
      });
    }

    const vidKey = getFirstAvailableKey(VIDEO_KEY_NAMES);
    const videoEndpoint = process.env.VIDEO_API_URL;

    if (!vidKey.value || !videoEndpoint) {
      return res.status(501).json({
        error: "video_provider_not_configured",
        message:
          "AI Video फीचर पर अभी काम चल रहा है—वीडियो सेवा की Key या URL सर्वर पर पूरी तरह नहीं जुड़ी है।"
      });
    }

    const response = await fetch(videoEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${vidKey.value}`
      },
      body: JSON.stringify({
        prompt,
        imageUrl: req.body?.imageUrl || req.body?.image || null
      })
    });

    const rawText = await response.text();
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { raw: rawText };
    }

    if (!response.ok || isQuotaError(rawText) || isQuotaError(parsed)) {
      const quotaHit = response.status === 429 || isQuotaError(rawText) || isQuotaError(parsed);
      return res.status(quotaHit ? 429 : response.status || 500).json({
        error: quotaHit ? "usage_exceeded" : "video_generation_failed",
        message: quotaHit
          ? "वीडियो सेवा की इस्तेमाल सीमा (usage_exceeded) पूरी हो गई है।"
          : parsed?.message || "वीडियो बनाने में समस्या आई।"
      });
    }

    const mediaUrl = extractMediaUrl(parsed);
    if (!mediaUrl) {
      return res.status(502).json({
        error: "missing_video_url",
        message: "वीडियो बन रहा है या अभी लिंक तैयार नहीं हुआ है।"
      });
    }

    return res.json({
      ok: true,
      url: mediaUrl,
      videoUrl: mediaUrl
    });
  } catch (err) {
    const quotaHit = isQuotaError(err);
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

// अनजान रूट के लिए साफ 404 जवाब
app.use((req, res) => {
  res.status(404).json({
    error: "not_found",
    message: `यह रूट (${req.method} ${req.originalUrl}) सर्वर पर मौजूद नहीं है।`
  });
});

// ग्लोबल एरर हैंडलर
app.use((err, req, res, next) => {
  const quotaHit = isQuotaError(err);
  res.status(quotaHit ? 429 : 500).json({
    error: quotaHit ? "usage_exceeded" : "internal_server_error",
    message: quotaHit
      ? "इस्तेमाल की सीमा (usage_exceeded) पूरी हो गई है।"
      : err?.message || "अप्रत्याशित सर्वर त्रुटि।"
  });
});

app.listen(PORT, () => {
  console.log(`atul-ai-server running on port ${PORT}`);
});
