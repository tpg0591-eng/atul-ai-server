// चारों प्लेटफ़ॉर्म्स की Keys को सुरक्षित Environment Variables / Secrets से पढ़ने वाला मॉड्यूल
const keysConfig = {
  replicate: process.env.REPLICATE_API_TOKEN || "",
  fal: process.env.FAL_KEY || "",
  poe: process.env.POE_API_KEY || "",
  openai: process.env.OPENAI_API_KEY || ""
};

function getAvailableProviders() {
  return {
    replicate: Boolean(keysConfig.replicate),
    fal: Boolean(keysConfig.fal),
    poe: Boolean(keysConfig.poe),
    openai: Boolean(keysConfig.openai)
  };
}

module.exports = {
  keysConfig,
  getAvailableProviders
};
