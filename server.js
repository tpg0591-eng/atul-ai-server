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
