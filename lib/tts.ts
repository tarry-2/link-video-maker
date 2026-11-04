// 음성 — ElevenLabs eleven_v4(최신·최고 자연스러움) with-timestamps. 글자별 타이밍 → 단어별 자막 타이밍(Remotion words).
import {writeFile} from 'node:fs/promises';
import {getStyle} from './styles';
import {ttsTypecast} from './typecast';
import {sttWordsWhisper, wordsToCharAlign} from './align';

// 목소리 목록 — 실제 ElevenLabs 한국어 보이스를 용도별로 큐레이션.
// use: 어떤 콘텐츠에 어울리는지(issue=이슈/경고/미스터리 진중, info=정보/건강 신뢰,
//      sell=판매/리뷰 밝음, heal=힐링/음식/여행 따뜻, anime=애니/동화/키즈 밝고 명랑). gender: 남/여.
export type VoiceInfo = {
  label: string;
  id: string;
  note: string;
  tip: string; // 이럴 때 쓰세요(사용자 가이드)
  gender: '남' | '여';
  use: ('issue' | 'info' | 'sell' | 'heal' | 'anime')[];
  anime?: boolean; // 애니/동화/키즈 전용 목소리(밝고 명랑, 성인 나레이션과 분리 표시)
  cat: string; // ★콘텐츠 카테고리(목소리 선택을 용도별로 묶어 보여줌 — 스릴러·시사·힐링 등, 테리 지시)
  engine?: 'eleven' | 'typecast'; // TTS 엔진. 없으면 eleven(id=ElevenLabs). typecast=id가 tc_...(타임스탬프 없어 STT로 싱크)
  emotion?: string; // 타입캐스트 감정 프리셋(normal/happy/toneup/whisper 등). 없으면 normal.
};
export const VOICES: Record<string, VoiceInfo> = {
  // ── 남성 진중(이슈·경고·미스터리) — 무게감·긴장감 ──
  shin: {label: 'Shin · 깊고 묵직', id: 'GNmgFU0yNiLKxTCw3OT9', note: '깊고 묵직한 저음', tip: '🎬 미스터리·사건·다큐에. 긴장감과 몰입을 줄 때', gender: '남', use: ['issue', 'info'], cat: '🎬 스릴러·미스터리'},
  juan: {label: 'Juan · 깊고 프로', id: 'hjCvGtSCRPyjYwe2lDf1', note: '깊고 또렷한 전문 나레이터', tip: '📰 시사·이슈·경고성 콘텐츠에. 신뢰감 있게', gender: '남', use: ['issue', 'info'], cat: '📰 시사·뉴스'},
  mirae: {label: 'Mirae · 차분 중년', id: 'TdWVmpJ5ISmH5crnLTIJ', note: '차분한 중년 남성', tip: '💰 재테크·창업·전문 정보에. 믿음직하게', gender: '남', use: ['issue', 'info'], cat: '💰 재테크·전문'},
  // ── 남성 자연(정보·건강) — 로봇소리 없는 자연스러움 ──
  jaewon: {label: 'Jaewon · 가장 자연', id: 'CcEnHvRQWqsfDDMt24RK', note: '로봇소리 0, 가장 사람같은', tip: '✅ AI 티 안 나게 하고 싶을 때 1순위. 어떤 정보든 무난', gender: '남', use: ['info', 'issue'], cat: '✅ 자연·무난(만능)'},
  hocho: {label: 'HoCho · 차분 신뢰', id: 'ZXhi0czBiSzyk3bQNu5W', note: '차분하고 신뢰가는', tip: '💊 건강·상식 정보에. 안정감 있게 설명', gender: '남', use: ['info'], cat: '💊 건강·정보'},
  mj: {label: 'MJ · 또렷 차분', id: 'jctVgUrrEJoJjGpfN5Ef', note: '또렷하고 자연스러운', tip: '💻 IT·리뷰에. 깔끔하고 명확하게', gender: '남', use: ['info', 'sell'], cat: '💻 IT·리뷰'},
  // ── 남성 밝음(판매·리뷰) — 에너지 ──
  clamon: {label: 'Clamon · 에너지', id: 'WXwRayfQq3D3Kys5yMx9', note: '밝고 에너지 넘치는', tip: '🛍️ 상품 홍보·광고에. 텐션 올려 구매 자극', gender: '남', use: ['sell'], cat: '🛍️ 광고·판매'},
  // ── 여성 따뜻(힐링·음식·여행) ──
  kyung: {label: 'Kyung · 따뜻 여성', id: 'JQaWvPoEUkcuOTfxFYpJ', note: '따뜻하고 차분한 여성 나레이터', tip: '🐾 반려동물·여행·힐링에. 포근하게', gender: '여', use: ['heal', 'info'], cat: '🌿 힐링·감성'},
  luna: {label: 'Luna · 다정 여성', id: 'kZJ3sOVD7WvNyF75aJZW', note: '다정하고 부드러운', tip: '🍳 음식·감성 콘텐츠에. 사랑스럽게', gender: '여', use: ['heal', 'sell'], cat: '🌿 힐링·감성'},
  suzie: {label: 'Suzie · 차분 30대', id: 'UqW1DivwFt1NwUMSGnTn', note: '차분한 30대 여성', tip: '🌿 건강·힐링·정보에. 편안하고 신뢰감', gender: '여', use: ['info', 'heal'], cat: '🌿 힐링·감성'},
  // ── 여성 밝음(판매·리뷰) ──
  yuna: {label: 'Yuna · 밝은 여성', id: 'ajfBUI2mmJMjvf2H6Yw7', note: '밝고 발랄한', tip: '✨ 꿀팁·리뷰·판매에. 발랄하고 친근하게', gender: '여', use: ['sell', 'heal'], cat: '🛍️ 광고·판매'},

  // ── 🎨 애니/동화/키즈 전용 — 밝고 명랑, 아이가 봐도 재밌는 톤(성인 나레이션과 분리) ──
  sujin: {label: 'Sujin · 명랑 애니', id: '9cino9hfS3ougiPeFvp1', note: '명랑하고 친근한 여성', tip: '🎨 애니·동화·키즈에. 밝고 사랑스럽게 들려줄 때', gender: '여', use: ['anime', 'heal'], anime: true, cat: '🎨 애니·동화'},
  juwon: {label: 'Juwon · 활기 애니', id: 'oZLQ9kHPMuIyd7Ja0YNU', note: '활기차고 표현력 풍부한 여성', tip: '🎨 애니·동화에. 리액션 크고 생동감 있게 읽어줄 때', gender: '여', use: ['anime', 'sell'], anime: true, cat: '🎨 애니·동화'},
  bokdeok: {label: 'Bokdeok · 맑은 누나', id: 'PjmtdeplRoyIlaqlTeS3', note: '맑고 밝은 누나 톤', tip: '🎨 애니·키즈에. 깨끗하고 또렷하게 동화 읽어줄 때', gender: '여', use: ['anime', 'heal'], anime: true, cat: '🎨 애니·동화'},
  taek: {label: 'Taek · 친근 소년', id: 'rCm09Tf1yMYbOyCRLDyB', note: '친근하고 동적인 소년 톤', tip: '🎨 애니·모험·동화에. 주인공 소년처럼 신나게', gender: '남', use: ['anime', 'info'], anime: true, cat: '🎨 애니·동화'},
  deoksu: {label: 'Deoksu · 귀여운 캐릭', id: 'IAETYMYM3nJvjnlkVTKI', note: '통통하고 귀여운 캐릭터 남성', tip: '🎨 애니·코믹에. 엉뚱하고 귀여운 캐릭터로', gender: '남', use: ['anime', 'sell'], anime: true, cat: '🎨 애니·동화'},

  // ── 🧒 어린이 목소리(실제 아이 톤) — ElevenLabs 라이브러리 kid 보이스. 한국어도 읽힘(다국어 모델).
  //   ※진짜 '유아(아기)' 목소리는 ElevenLabs에 없음(미성년 음성 제한) → '어린이' 톤이 최선.
  kidGudiya: {label: 'Gudiya · 순수한 여자아이', id: 'e3FEEanj39p8QCSMe8iV', note: '순수하고 맑은 여자아이', tip: '🧒 어린이 주인공·동화 나레이션에. 천진하게', gender: '여', use: ['anime', 'heal'], anime: true, cat: '🧒 어린이'},
  kidPiku: {label: 'Piku · 발랄한 여자아이', id: 'EeQEodFZVtBkjtgK3HBc', note: '표현력 풍부한 여자아이', tip: '🧒 어린이 캐릭터·신나는 동화에. 생동감 있게', gender: '여', use: ['anime', 'sell'], anime: true, cat: '🧒 어린이'},
  kidJohnny: {label: 'Johnny · 차분한 남자아이', id: '8JVbfL6oEdmuxKn5DK2C', note: '차분하고 진지한 남자아이', tip: '🧒 어린이 주인공·잔잔한 동화에. 또렷하게', gender: '남', use: ['anime', 'info'], anime: true, cat: '🧒 어린이'},
  kidLeo: {label: 'Leo · 귀여운 꼬마', id: '1tDEBGOo8EqEPApM49eJ', note: '밝고 에너지 넘치는 꼬마', tip: '🧒 어린이 모험·코믹 동화에. 신나고 귀엽게', gender: '남', use: ['anime', 'sell'], anime: true, cat: '🧒 어린이'},

  // ══════════════════════════════════════════════════════════════════
  // ★ 타입캐스트(Typecast ssfm-v31) — 한국어 자연스러움 최강급, 요즘 유튜브 쇼츠 인기 보이스.
  //   engine='typecast', id=tc_… (타임스탬프 미제공 → 생성 음성을 STT로 되돌려 자막 싱크, align.ts).
  //   emotion=기본 감정 프리셋(normal/happy/sad/angry/whisper/toneup/tonedown).
  // ══════════════════════════════════════════════════════════════════
  tcPiljae: {label: '필재 · 능청 이야기꾼 🔥', id: 'tc_68257f68bc6e3c161ab5078d', note: '능청스럽게 썰 푸는 남성(쇼츠 최고 인기)', tip: '🔥 이슈·썰·사이다에. 능청스럽게 몰입시킬 때 1순위', gender: '남', use: ['issue', 'info', 'sell'], cat: '🔥 능청·썰 (인기)', engine: 'typecast', emotion: 'normal'},
  tcHanjun: {label: '한준 · 다큐 내레이션', id: 'tc_618b1849ef7827cfea34ea1e', note: '묵직한 다큐 남성', tip: '🎬 다큐·미스터리·사건에. 몰입감 있게', gender: '남', use: ['issue', 'info'], cat: '🎬 다큐·이슈', engine: 'typecast', emotion: 'normal'},
  tcMinjun: {label: '민준 · 진중 다큐', id: 'tc_643fa086abd682c4af98e853', note: '진중한 다큐 남성', tip: '🎬 사건·시사·경고성에. 진지하게', gender: '남', use: ['issue', 'info'], cat: '🎬 다큐·이슈', engine: 'typecast', emotion: 'normal'},
  tcJinwoo: {label: '진우 · 오디오북', id: 'tc_632293f759d649937b97f323', note: '차분한 설명형 남성', tip: '📖 정보·오디오북·설명에. 안정감 있게', gender: '남', use: ['info'], cat: '📖 정보·설명', engine: 'typecast', emotion: 'normal'},
  tcJihun: {label: '지훈 · 또렷 진중', id: 'tc_61f0859907085fc68561c9a1', note: '또렷하고 사람같은 남성(쇼츠 인기)', tip: '✅ 어떤 정보든 무난. AI 티 안 나게', gender: '남', use: ['info', 'issue'], cat: '✅ 자연·무난', engine: 'typecast', emotion: 'normal'},
  tcSejin: {label: '세진 · 리뷰·대화', id: 'tc_61de29497924994f5abd68db', note: '자연스러운 20~30대 남성', tip: '💻 리뷰·브이로그·설명에. 친근하게', gender: '남', use: ['info', 'sell'], cat: '💻 리뷰·설명', engine: 'typecast', emotion: 'normal'},
  tcChangsu: {label: '박창수 · 능청 사투리', id: 'tc_6059dad0b83880769a50502f', note: '충청도 사투리 능청 남성', tip: '🛍️ 유머·리뷰·먹방에. 능청스럽고 웃기게', gender: '남', use: ['sell', 'info'], cat: '🛍️ 능청 리뷰(사투리)', engine: 'typecast', emotion: 'toneup'},
  tcSeohyun: {label: '서현 · 아나운서 여', id: 'tc_69f2e455ea79fd197aa0476f', note: '또렷한 아나운서 여성', tip: '📰 뉴스·정보·시사에. 신뢰감 있게', gender: '여', use: ['info', 'issue'], cat: '📰 뉴스·아나운서', engine: 'typecast', emotion: 'normal'},
  tcJiseon: {label: '지선 · 힐링 스토리 여', id: 'tc_6a4f2130d153a5cac8e19996', note: '차분한 스토리텔링 여성', tip: '🌿 힐링·오디오북·감성에. 편안하게', gender: '여', use: ['heal', 'info'], cat: '🌿 힐링·감성', engine: 'typecast', emotion: 'normal'},
  tcJanet: {label: '재닛 · 밝은 판매 여', id: 'tc_67edd9343da73ae7896e347d', note: '밝고 친근한 여성', tip: '🛍️ 리뷰·판매·광고에. 발랄하게', gender: '여', use: ['sell', 'heal'], cat: '🛍️ 광고·판매', engine: 'typecast', emotion: 'toneup'},
  tcNayun: {label: '나윤 · 친근 대화 여', id: 'tc_6aab6f4f07622ec83b7ec21a', note: '친근한 대화체 여성', tip: '💬 일상·브이로그·꿀팁에. 친구처럼', gender: '여', use: ['heal', 'sell'], cat: '💬 밝은·친근', engine: 'typecast', emotion: 'normal'},
  tcJunwoo: {label: '준우 · 아기 (남)', id: 'tc_6a98d65b0402016f616a7ac3', note: '귀여운 아기 남자아이', tip: '🧒 아기·키즈·동화 캐릭터에. 깜찍하게', gender: '남', use: ['anime', 'heal'], anime: true, cat: '🧒 아기·어린이', engine: 'typecast', emotion: 'normal'},
  tcWoony: {label: '우니 · 아기 (남)', id: 'tc_69c1f8e4f8842d80fbe7fa4f', note: '깜찍한 아기 남자아이', tip: '🧒 아기·키즈·코믹 캐릭터에. 발랄하게', gender: '남', use: ['anime', 'sell'], anime: true, cat: '🧒 아기·어린이', engine: 'typecast', emotion: 'toneup'},
};

// 애니 스타일 기본 목소리(사용자가 목소리 직접 안 고르면 이걸로 추천).
export const ANIME_DEFAULT_VOICE = 'sujin';
// ★최후 기본 목소리 — 반드시 VOICES에 실존하는 키여야 한다. (예전 'adam'은 VOICES에 없어서
//   VOICES.adam.id가 undefined.id로 터졌다 → 가장 자연스러운 jaewon으로.)
export const DEFAULT_VOICE = 'jaewon';

// 목소리 키 결정 — 단일 소스. 사용자가 고른 게 있으면 그걸, 없으면 애니면 애니 목소리, 아니면 카테고리 추천,
// 최후엔 DEFAULT_VOICE. ★항상 VOICES에 존재하는 키를 반환(없는 키면 DEFAULT로 보정). 모든 경로가 이걸 써야 일관.
export function pickVoice(voice: string | undefined, presetVoice: string | undefined, imageStyle?: string): string {
  // 스타일이 애니 보이스 계열(키즈 동화)일 때만 애니 기본 목소리로. 칠판·인포 등 신규 일러스트는 카테고리 추천 유지.
  const animeVoice = getStyle(imageStyle).animeVoice;
  const pick = voice || (animeVoice ? ANIME_DEFAULT_VOICE : (presetVoice || DEFAULT_VOICE));
  return VOICES[pick] ? pick : DEFAULT_VOICE;
}

export type CharAlign = {ch: string; start: number; end: number}[];
export type Word = {t: string; s: number; e: number}; // s,e = 프레임

// 음성용 텍스트 정제 — TTS가 느낌표에 인위적으로 억양을 확 올려(로봇처럼) 끊는 걸 방지.
// 자막(화면)에는 원문 그대로 두고, ★음성으로 보낼 때만 부호를 부드럽게 바꾼다.
function speakable(text: string): string {
  return text
    // ★TTS 안전망: 혹시 남은 화면 지문·효과음을 음성에서 제거(대사만 읽히게). script.ts가 1차로 거르는 2중 방어.
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/（[^）]*）/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/[!]+/g, ',') // 느낌표 → 쉼표(자연스러운 짧은 쉼, 억양 안 튐)
    .replace(/[?]{2,}/g, '?') // 물음표 연발 정리
    .replace(/~+/g, '') // 물결은 음성에선 무의미 → 제거
    .replace(/\.{2,}/g, ',') // 말줄임표 → 쉼표
    .replace(/([가-힣])\1{2,}/g, '$1$1') // 같은 글자 3번 이상 반복 축소(휘휘휘휘→휘휘)
    .replace(/,\s*,+/g, ',') // 쉼표 중복 정리
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// ElevenLabs 음성 생성 + 글자별 타이밍 반환
export async function ttsEleven(
  key: string,
  text: string,
  outPath: string,
  voiceId: string,
): Promise<CharAlign | null> {
  const r = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`,
    {
      method: 'POST',
      headers: {'xi-api-key': key, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        text: speakable(text).slice(0, 2500),
        // ★eleven_v4 = 최신·가장 자연스럽고 감정 풍부(테리 청취 확정 2026-09-30). 한국어+타임스탬프 지원.
        model_id: 'eleven_v4',
        voice_settings: {
          // ★영화급 깨끗함: 목소리 갈라짐·울림(아티팩트)은 'style 높고 stability 낮을 때' 생긴다(ElevenLabs 알려진 거).
          //   → stability 0.55로 올려 흔들림·갈라짐 제거, style 0.2로 낮춰 과장 아티팩트 제거(감정은 유지).
          //   speaker_boost는 공명(울림)을 키울 수 있어 끈다 → 또렷하고 안정적인 내레이션.
          stability: 0.55,
          similarity_boost: 0.85,
          style: 0.2,
          use_speaker_boost: false,
        },
      }),
      signal: AbortSignal.timeout(120000),
    },
  );
  if (!r.ok)
    throw new Error(
      `ElevenLabs 실패 ${r.status}: ${(await r.text()).slice(0, 150)}`,
    );
  const d: any = await r.json();
  await writeFile(outPath, Buffer.from(d.audio_base64, 'base64'));
  const al = d.alignment || d.normalized_alignment;
  if (!al?.characters) return null;
  return al.characters.map((ch: string, i: number) => ({
    ch,
    start: al.character_start_times_seconds[i],
    end: al.character_end_times_seconds[i],
  }));
}

// ★통짜 나레이션: 여러 장면 대사를 한 번에 TTS 생성 → 억양이 자연스럽게 이어짐(조각내면 억양이 반대로 노는 문제 해결).
// 반환: 통짜 오디오 파일 + 글자별 align + 각 장면의 [시작초, 끝초] 구간.
export async function ttsElevenJoined(
  key: string,
  narrations: string[],
  outPath: string,
  voiceId: string,
): Promise<{align: CharAlign | null; sceneRanges: [number, number][]}> {
  // 장면 사이에 자연스러운 쉼(마침표+공백)을 넣어 한 문단으로 읽게 한다.
  const speakables = narrations.map((n) => speakable(n));
  const joined = speakables.join(' ');
  const align = await ttsEleven(key, joined, outPath, voiceId);
  if (!align) return {align: null, sceneRanges: narrations.map(() => [0, 0])};
  return {align, sceneRanges: computeSceneRanges(align, speakables)};
}

// 통짜 오디오의 글자 타임스탬프(align) + 장면별 대사(speakables)로 각 장면의 [시작초,끝초] 구간 계산.
// ★엔진 공용: ElevenLabs(글자 타임스탬프) / 타입캐스트(STT→CharAlign) 둘 다 이걸로 장면 경계를 잡는다.
//   장면 경계를 글자 개수가 아니라 '한글 글자 순차 매칭'으로 잡아, 숫자 풀어읽기(89→"팔십구") 어긋남을 흡수한다.
export function computeSceneRanges(align: CharAlign, speakables: string[]): [number, number][] {
  const audioEnd = align[align.length - 1].end;
  const sceneRanges: [number, number][] = [];
  let ci = 0; // align 커서
  for (let si = 0; si < speakables.length; si++) {
    const isLast = si === speakables.length - 1;
    const targetHangul = speakables[si].replace(/[^가-힣]/g, '');
    const startT = align[Math.min(ci, align.length - 1)]?.start ?? 0;
    let matched = 0;
    let lastEnd = startT;
    if (isLast) {
      lastEnd = audioEnd; // 마지막 장면은 무조건 오디오 끝까지
      ci = align.length;
    } else {
      const need = targetHangul.length;
      while (ci < align.length && matched < need) {
        if (/[가-힣]/.test(align[ci].ch)) {
          matched++;
          lastEnd = align[ci].end;
        }
        ci++;
      }
      // 다음 장면 시작 전 공백/기호는 이번 장면 끝에 포함(자연스러운 컷)
      while (ci < align.length && !/[가-힣0-9A-Za-z]/.test(align[ci].ch)) {
        lastEnd = align[ci].end;
        ci++;
      }
    }
    sceneRanges.push([startT, lastEnd]);
  }
  return sceneRanges;
}

// ★통합 TTS — voiceKey의 engine을 보고 ElevenLabs(글자 타임스탬프) 또는 타입캐스트(STT 싱크)로 생성.
//   반환 포맷은 동일({align, sceneRanges})이라 pipeline·manual·server가 엔진을 신경 쓸 필요 없다.
//   타입캐스트 크레딧 소진 시 ttsTypecast가 TypecastQuotaError를 던짐 → 상위에서 "한도부족" 로그.
export async function ttsJoined(
  keys: {elevenlabs?: string; typecast?: string; openai?: string},
  narrations: string[],
  outPath: string,
  voiceKey: string,
): Promise<{align: CharAlign | null; sceneRanges: [number, number][]}> {
  const v = VOICES[voiceKey] || VOICES[DEFAULT_VOICE];
  if (v.engine === 'typecast') {
    const speakables = narrations.map((n) => speakable(n));
    const joined = speakables.join(' ');
    await ttsTypecast(keys.typecast || '', joined, outPath, v.id, {emotion: v.emotion});
    // 타입캐스트는 타임스탬프가 없으므로 Whisper STT로 단어 타이밍 → CharAlign 변환(자막 싱크).
    const {words} = await sttWordsWhisper(keys.openai || '', outPath);
    const align = wordsToCharAlign(words);
    if (!align.length) return {align: null, sceneRanges: narrations.map(() => [0, 0])};
    return {align, sceneRanges: computeSceneRanges(align, speakables)};
  }
  return ttsElevenJoined(keys.elevenlabs || '', narrations, outPath, v.id);
}

// 글자별 타이밍 → 단어별 {t, s(프레임), e(프레임)}.
// baseSec=이 장면이 통짜 오디오에서 시작하는 시각(자막 프레임을 장면 로컬로 맞춤).
// clip=이 장면 구간 [시작초,끝초]가 주어지면 그 구간의 글자만 사용(통짜 오디오 공유용).
export function alignToWords(
  align: CharAlign | null,
  fps: number,
  baseSec = 0,
  clip?: [number, number],
): Word[] {
  if (!align?.length) return [];
  const words: Word[] = [];
  let cur = '';
  let startT = 0;
  let lastEnd = 0;
  const flush = () => {
    if (cur.trim()) {
      words.push({
        t: cur.trim(),
        s: Math.round((startT - baseSec) * fps),
        e: Math.round((lastEnd - baseSec) * fps),
      });
    }
    cur = '';
  };
  for (const c of align) {
    if (clip && (c.start < clip[0] - 0.05 || c.end > clip[1] + 0.05)) continue;
    if (/\s/.test(c.ch)) {
      flush();
    } else {
      if (!cur) startT = c.start;
      cur += c.ch;
      lastEnd = c.end;
    }
  }
  flush();
  return words;
}

// 오디오 길이(초) — 단어 타이밍 마지막 값으로 근사(정확한 값은 렌더 시 ffprobe로 보정 가능)
export function audioDurationFromAlign(align: CharAlign | null): number {
  if (!align?.length) return 0;
  return align[align.length - 1].end;
}
