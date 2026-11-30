import { GoogleGenAI, Modality } from "@google/genai";

/**
 * AI-08 — Resposta em áudio (TTS) a partir do TEXTO REAL da resposta do assistente.
 *
 * O áudio nunca tem conteúdo diferente do texto: o texto é o que já foi respondido (com valores vindos do sistema).
 * Sem chave do Gemini ⇒ não há áudio (o texto continua sendo entregue). Nada é gravado: o áudio é gerado sob
 * demanda e devolvido ao canal/painel.
 *
 * O Gemini TTS devolve PCM 16 bits mono (24 kHz por padrão, informado no mimeType); aqui empacotamos em WAV,
 * que tocadores e o WhatsApp aceitam. Valor/limites revisados antes de homologar (BLK-04).
 */
export const MAX_TTS_CHARS = 1_500;

export interface SpeechSynthesizer {
  readonly model: string;
  synthesize(text: string): Promise<{ wav: Uint8Array; seconds: number }>;
}

/** Texto falado: sem marcação de Markdown/emoji que o leitor pronunciaria; corta em frase quando passa do limite. */
export function speakableText(text: string): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`#>~|]/g, "")
    .replace(/https?:\/\/\S+/g, "link no texto")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean.length <= MAX_TTS_CHARS) return clean;
  const cut = clean.slice(0, MAX_TTS_CHARS);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return `${(end > MAX_TTS_CHARS * 0.5 ? cut.slice(0, end + 1) : cut).trim()} O restante está no texto.`;
}

/** Cabeçalho RIFF/WAVE para PCM inteiro little-endian. */
export function pcmToWav(pcm: Uint8Array, sampleRate = 24_000, channels = 1, bitsPerSample = 16): Uint8Array {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const ascii = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  ascii(0, "RIFF");
  v.setUint32(4, 36 + pcm.byteLength, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, byteRate, true);
  v.setUint16(32, (channels * bitsPerSample) / 8, true);
  v.setUint16(34, bitsPerSample, true);
  ascii(36, "data");
  v.setUint32(40, pcm.byteLength, true);
  const out = new Uint8Array(44 + pcm.byteLength);
  out.set(new Uint8Array(header), 0);
  out.set(pcm, 44);
  return out;
}

/** "audio/L16;codec=pcm;rate=24000" ⇒ 24000 (padrão 24 kHz). */
export function sampleRateFromMime(mime: string | undefined): number {
  const m = mime?.match(/rate=(\d{4,6})/);
  return m ? Number(m[1]) : 24_000;
}

export class GeminiSpeechSynthesizer implements SpeechSynthesizer {
  private readonly client: GoogleGenAI;
  constructor(apiKey: string, readonly model: string, private readonly voice: string) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async synthesize(text: string): Promise<{ wav: Uint8Array; seconds: number }> {
    const spoken = speakableText(text);
    if (!spoken) throw new Error("texto vazio para áudio");
    const res = await this.client.models.generateContent({
      model: this.model,
      contents: [{ role: "user", parts: [{ text: spoken }] }],
      config: {
        responseModalities: [Modality.AUDIO],
        speechConfig: { languageCode: "pt-BR", voiceConfig: { prebuiltVoiceConfig: { voiceName: this.voice } } },
        httpOptions: { timeout: 30_000 },
      },
    });
    const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part?.inlineData?.data) throw new Error("provedor não devolveu áudio");
    const pcm = new Uint8Array(Buffer.from(part.inlineData.data, "base64"));
    const rate = sampleRateFromMime(part.inlineData.mimeType);
    return { wav: pcmToWav(pcm, rate), seconds: pcm.byteLength / (rate * 2) };
  }
}

/** Sem GEMINI_API_KEY ⇒ null (o assistente responde só em texto). Modelo/voz configuráveis. */
export function getSpeechSynthesizer(): SpeechSynthesizer | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GeminiSpeechSynthesizer(key, process.env.GEMINI_TTS_MODEL?.trim() || "gemini-2.5-flash-preview-tts", process.env.GEMINI_TTS_VOICE?.trim() || "Kore");
}
