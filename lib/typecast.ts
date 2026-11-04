// 타입캐스트(Typecast) TTS — ssfm-v31, 한국어 자연스러움 최강급(요즘 유튜브 쇼츠 인기 보이스).
// ★ElevenLabs와 달리 글자 타임스탬프를 안 준다 → 생성한 음성을 STT(align.ts)로 되돌려 자막 싱크.
// ★무료 크레딧 소진 시 TypecastQuotaError를 던져 상위에서 "한도부족"으로 로그에 찍게 한다(테리 지시).
import {writeFile} from 'node:fs/promises';

// 크레딧 소진/한도 초과 전용 에러 — 상위(pipeline/manual/server)에서 잡아 "한도부족"으로 로그.
export class TypecastQuotaError extends Error {
  constructor(msg: string) {
    super(msg);
    this.name = 'TypecastQuotaError';
  }
}

export type TcEmotion = 'normal' | 'happy' | 'sad' | 'angry' | 'whisper' | 'toneup' | 'tonedown';

// 타입캐스트로 한국어 음성 생성 → outPath(mp3)에 저장. 타임스탬프는 없음(STT로 별도 복원).
export async function ttsTypecast(
  apiKey: string,
  text: string,
  outPath: string,
  voiceId: string,
  opts: {emotion?: string; emotionIntensity?: number; tempo?: number; format?: 'mp3' | 'wav'} = {},
): Promise<void> {
  if (!apiKey) throw new TypecastQuotaError('타입캐스트 API 키 없음(키 설정 필요)');
  const body: any = {
    text: text.slice(0, 2000),
    voice_id: voiceId,
    model: 'ssfm-v31',
    language: 'kor',
    output: {audio_format: opts.format || 'mp3', ...(opts.tempo ? {audio_tempo: opts.tempo} : {})},
  };
  // 감정 프리셋(normal은 기본이라 생략). happy/toneup/whisper 등일 때만 prompt.
  if (opts.emotion && opts.emotion !== 'normal') {
    body.prompt = {emotion_type: 'preset', emotion_preset: opts.emotion, emotion_intensity: opts.emotionIntensity ?? 1.3};
  }
  const r = await fetch('https://api.typecast.ai/v1/text-to-speech', {
    method: 'POST',
    headers: {'X-API-KEY': apiKey, 'Content-Type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) {
    const t = (await r.text()).slice(0, 300);
    // 402(결제필요)·429(한도)·크레딧/잔액 키워드 → 한도부족으로 분류(상위서 ElevenLabs 폴백 또는 로그).
    if (r.status === 402 || r.status === 429 || /credit|quota|insufficient|balance|limit|exceed/i.test(t)) {
      throw new TypecastQuotaError(`타입캐스트 한도부족(무료 크레딧 소진) ${r.status}: ${t}`);
    }
    throw new Error(`타입캐스트 TTS 실패 ${r.status}: ${t}`);
  }
  await writeFile(outPath, Buffer.from(await r.arrayBuffer()));
}
