import { afterEach, describe, expect, it } from "vitest";
import { MAX_TTS_CHARS, getSpeechSynthesizer, pcmToWav, sampleRateFromMime, speakableText } from "@/server/ai/speech";

describe("resposta em áudio (AI-08)", () => {
  afterEach(() => { delete process.env.GEMINI_API_KEY; });

  it("texto falado = texto da resposta, sem Markdown, emoji nem URL soletrada", () => {
    expect(speakableText("**Saldo** do mês: R$ 1.250,00 ✅\nVeja https://exemplo.test/x")).toBe("Saldo do mês: R$ 1.250,00 Veja link no texto");
  });

  it("texto longo corta numa frase e avisa que o resto está no texto", () => {
    const long = `${"Frase curta com valores. ".repeat(100)}`;
    const s = speakableText(long);
    expect(s.length).toBeLessThanOrEqual(MAX_TTS_CHARS + 40);
    expect(s.endsWith("O restante está no texto.")).toBe(true);
    expect(s).toMatch(/valores\. O restante/);
  });

  it("WAV válido a partir de PCM 16 bits (cabeçalho RIFF correto)", () => {
    const pcm = new Uint8Array(48_000); // 1 s a 24 kHz mono 16 bits
    const wav = pcmToWav(pcm, sampleRateFromMime("audio/L16;codec=pcm;rate=24000"));
    const v = new DataView(wav.buffer);
    const ascii = (o: number, n: number) => String.fromCharCode(...wav.slice(o, o + n));
    expect([ascii(0, 4), ascii(8, 4), ascii(12, 4), ascii(36, 4)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(v.getUint32(4, true)).toBe(36 + 48_000);
    expect(v.getUint32(24, true)).toBe(24_000);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getUint32(40, true)).toBe(48_000);
    expect(sampleRateFromMime(undefined)).toBe(24_000);
  });

  it("sem chave do Gemini: não há sintetizador (resposta segue só em texto)", () => {
    expect(getSpeechSynthesizer()).toBeNull();
    process.env.GEMINI_API_KEY = "teste-fake-gemini-tts";
    expect(getSpeechSynthesizer()?.model).toMatch(/tts/);
  });
});
