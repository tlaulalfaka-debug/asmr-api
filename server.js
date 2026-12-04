require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { GoogleGenAI } = require("@google/genai");

const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 }, // 100 MB
});

const PORT = process.env.PORT || 3000;

app.get("/", (req, res) => {
  res.json({ ok: true, service: "asmr-api", endpoint: "POST /api/analyze-video" });
});

app.get("/health", (req, res) => {
  res.json({ ok: true });
});

app.post("/api/analyze-video", upload.single("video"), async (req, res) => {
  let uploadedFile = null;
  try {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({ ok: false, error: "GEMINI_API_KEY belum diisi di server" });
    }
    if (!req.file) {
      return res.status(400).json({ ok: false, error: "Tidak ada file video. Kirim sebagai form-data field 'video'." });
    }
    if (!req.file.mimetype.startsWith("video/")) {
      return res.status(400).json({ ok: false, error: "File harus video, bukan " + req.file.mimetype });
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    // Upload video ke Gemini Files API
    const blob = new Blob([req.file.buffer], { type: req.file.mimetype });
    uploadedFile = await ai.files.upload({
      file: blob,
      config: { mimeType: req.file.mimetype, displayName: req.file.originalname || "video.mp4" },
    });

    // Tunggu sampai file siap diproses
    let file = uploadedFile;
    for (let i = 0; i < 30; i++) {
      file = await ai.files.get({ name: uploadedFile.name });
      if (file.state === "ACTIVE") break;
      if (file.state === "FAILED") throw new Error("Gagal memproses video di Gemini");
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (file.state !== "ACTIVE") throw new Error("Video terlalu lama diproses di Gemini, coba lagi");

    const userPrompt =
      req.body.prompt ||
      `Analisis video ASMR pijat ini secara detail dalam Bahasa Indonesia.
Fokus ke: 1) cacat visual (tangan/kaki berubah bentuk, jari jadi jari kaki, wajah berubah, pakaian berubah),
2) di detik ke berapa cacat itu muncul, 3) konsistensi tempat, pencahayaan, dan posisi karakter,
4) kualitas suara hujan dan pijatan.
Balas dalam JSON dengan format: {"ringkasan": "...", "cacat": [{"detik": 0, "penjelasan": "..."}], "saran_perbaikan": "..."}.
Kalau tidak ada cacat, isi array cacat dengan [].`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: [
        {
          role: "user",
          parts: [
            { fileData: { fileUri: file.uri, mimeType: file.mimeType } },
            { text: userPrompt },
          ],
        },
      ],
    });

    const text = response.text || "";
    let parsed = null;
    try {
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start >= 0 && end > start) parsed = JSON.parse(text.slice(start, end + 1));
    } catch (e) {
      // biarkan parsed null, kirim teks mentah
    }

    return res.json({ ok: true, analysis: parsed || text, raw: text });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ ok: false, error: err.message || "Gagal menganalisis video" });
  } finally {
    // Bersihkan file di Gemini supaya tidak menumpuk
    if (uploadedFile) {
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
        await ai.files.delete({ name: uploadedFile.name });
      } catch (e) {}
    }
  }
});

app.listen(PORT, () => {
  console.log("asmr-api jalan di port " + PORT);
});
