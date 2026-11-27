const $ = (id) => document.getElementById(id);

// 롱프레스/우클릭 메뉴(공유·저장·복사) 차단 — 이미지·영상·글자 전부. 입력칸(타이핑 필요)만 예외.
document.addEventListener('contextmenu', (e) => {
  const t = e.target;
  if (t && /^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
  if (t && t.isContentEditable) return;
  e.preventDefault();
});

// ★한 번에 영상 하나만 재생 — 카드 결과와 studio 편집기 영상이 동시에 돌아 BGM이 섞이는 문제 방지.
document.addEventListener('play', (e) => {
  if (e.target.tagName !== 'VIDEO') return;
  document.querySelectorAll('video').forEach((v) => { if (v !== e.target && !v.paused) v.pause(); });
}, true);

let selectedPreset = null;
let mode = 'auto'; // auto | topic | manual
let uploadedImages = []; // dataURL 배열

// ── 탭 전환 ──
$('tab-auto').onclick = () => setMode('auto');
$('tab-topic').onclick = () => setMode('topic');
$('tab-manual').onclick = () => setMode('manual');
$('tab-batch').onclick = () => setMode('batch');
$('tab-card').onclick = () => setMode('card');
function applyMode(m) {
  mode = m;
  for (const t of ['auto', 'topic', 'manual', 'batch', 'card']) {
    $('tab-' + t)?.classList.toggle('active', m === t);
    $('pane-' + t)?.classList.toggle('hidden', m !== t);
  }
  // 배치 모드에선 공용 제작 버튼 숨김(자체 생성 버튼 사용).
  const gen = $('generate'); if (gen) gen.classList.toggle('hidden', m === 'batch');
  // 카드 모드일 땐 오른쪽 studio 편집기를 숨긴다(카드는 studio 시스템을 안 쓰므로 혼란 방지).
  document.querySelector('.app-grid')?.classList.toggle('card-mode', m === 'card');
  // 작업 내역 완전 분리 — 영상 모드=영상 내역 / 카드 모드=카드 내역(서로 숨김).
  $('video-history-section')?.classList.toggle('hidden', m === 'card');
  $('card-history-section')?.classList.toggle('hidden', m !== 'card');
  if (m !== 'card') $('card-editor')?.classList.add('hidden'); // 카드모드 벗어나면 편집창 닫기
  if (m === 'card') loadCardHistory();
  // 카드 모드는 대본 검토 단계가 없어 버튼 라벨을 바로 제작으로.
  if (gen) gen.textContent = m === 'card' ? '🎴 카드 대본 만들기' : '🎬 영상 만들기';
  // 공용 세부설정은 영상계열(auto/topic/manual/batch)에서만. 카드는 자체 설정이 있어 숨김.
  $('detail-settings')?.classList.toggle('hidden', m === 'card');
  // 오른쪽 안내: 카드 모드=카드 안내, 그 외=영상 안내(preview-hint). 서로 숨겨 :has()가 꼬이지 않게.
  $('card-hint')?.classList.toggle('hidden', m !== 'card');
  $('preview-hint')?.classList.toggle('hidden', m === 'card');
  // 영상 종류(움직임)·오디오 토글은 카드 모드에선 숨김(자체 설정).
  $('advanced-row')?.classList.toggle('hidden', m === 'card');
  $('audio-row')?.classList.toggle('hidden', m === 'card');
  // 제목 폰트는 모든 탭(영상·카드·배치)에서 항상 보이게(테리: 모든 탭에 다 떠야 함). 카드도 '자동'이면 스킨 폰트 유지, 고르면 적용.
  if (m === 'batch' && typeof window.startBatchPoll === 'function') window.startBatchPoll();
}
function setMode(m) { applyMode(m); saveFormState(); }

// ── 주제 추천(링크·이미지 없이) ──
// 추천 결과 렌더(저장된 상태 복원에도 재사용). selected=이전에 고른 주제 제목.
function renderTopics(topics, selected) {
  const list = $('topic-list');
  window.__topics = topics || [];
  list.innerHTML = (topics || []).map((t) =>
    `<button class="topic-item" type="button" data-title="${(t.title || '').replace(/"/g, '&quot;')}">${t.title || ''}${t.why ? `<span class="topic-why">${t.why}</span>` : ''}</button>`
  ).join('');
  list.querySelectorAll('.topic-item').forEach((b) => b.addEventListener('click', () => {
    list.querySelectorAll('.topic-item').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    $('topic-input').value = b.dataset.title;
    saveFormState();
  }));
  if (selected) {
    const sel = [...list.querySelectorAll('.topic-item')].find((b) => b.dataset.title === selected);
    if (sel) sel.classList.add('active');
  }
}
$('topic-fetch')?.addEventListener('click', async () => {
  const st = $('topic-state'), list = $('topic-list');
  st.textContent = '요즘 잘 되는 주제 찾는 중…';
  list.innerHTML = '';
  try {
    const r = await fetch('/api/topics?preset=' + encodeURIComponent(selectedPreset || ''));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '실패');
    if (!d.topics || !d.topics.length) { st.textContent = '추천 결과가 없어요. 다시 시도해 주세요.'; return; }
    st.textContent = '마음에 드는 주제를 누르세요 (다시 누르면 새 주제).';
    renderTopics(d.topics);
    saveFormState();
  } catch (e) { st.textContent = e.message; }
});

// ── 🔥 실시간 급상승 트렌드(Google Trends) — 지금 뜨는 주제로 바로 만들기 ──
let trendGeo = 'KR';
function renderTrends(trends) {
  const list = $('trend-list'); if (!list) return;
  list.innerHTML = (trends || []).map((t) => {
    const kw = (t.keyword || '').replace(/"/g, '&quot;');
    const news = t.news ? `<span class="topic-why">📰 ${(t.news || '').replace(/</g, '&lt;').slice(0, 44)}</span>` : '';
    return `<button class="topic-item trend-item" type="button" data-title="${kw}"><span class="trend-fire">🔥 ${kw}</span> <span class="trend-traffic">${t.traffic || ''}</span>${news}</button>`;
  }).join('');
  list.querySelectorAll('.trend-item').forEach((b) => b.addEventListener('click', () => {
    list.querySelectorAll('.trend-item').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    // 트렌드 키워드를 주제 입력으로 — 바로 "영상 만들기" 가능.
    if ($('topic-input')) $('topic-input').value = b.dataset.title;
    saveFormState();
  }));
}
async function fetchTrends() {
  const st = $('trend-state'), list = $('trend-list');
  if (!st || !list) return;
  st.textContent = (trendGeo === 'KR' ? '한국' : '해외') + ' 실시간 급상승을 불러오는 중…';
  list.innerHTML = '';
  try {
    const r = await fetch('/api/trends?geo=' + trendGeo);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '실패');
    if (!d.trends || !d.trends.length) { st.textContent = '지금은 트렌드를 못 가져왔어요. 잠시 후 새로고침하세요.'; return; }
    st.textContent = '지금 검색이 폭발하는 주제예요 — 누르면 아래 "주제"로 들어가요 (바로 영상 만들기 가능).';
    renderTrends(d.trends);
  } catch (e) { st.textContent = '트렌드 로딩 실패: ' + e.message; }
}
document.querySelectorAll('.trend-geo').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.trend-geo').forEach((x) => x.classList.remove('active')); b.classList.add('active');
  trendGeo = b.dataset.geo || 'KR'; fetchTrends();
}));
$('trend-refresh')?.addEventListener('click', fetchTrends);
// 주제 탭이 처음 열릴 때 트렌드 자동 로드(한 번).
let trendsLoaded = false;
function maybeLoadTrends() { if (!trendsLoaded && !$('pane-topic')?.classList.contains('hidden')) { trendsLoaded = true; fetchTrends(); } }
$('tab-topic')?.addEventListener('click', () => setTimeout(maybeLoadTrends, 50));
maybeLoadTrends();

// ── 카드뉴스: 주제 추천(기존 /api/topics 재사용) ──
$('card-topic-fetch')?.addEventListener('click', async () => {
  const st = $('card-topic-state'), list = $('card-topic-list');
  st.textContent = '요즘 잘 되는 주제 찾는 중…'; list.innerHTML = '';
  try {
    const r = await fetch('/api/topics?preset=' + encodeURIComponent(selectedPreset || ''));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '실패');
    if (!d.topics || !d.topics.length) { st.textContent = '추천 결과가 없어요.'; return; }
    st.textContent = '마음에 드는 주제를 누르세요.';
    list.innerHTML = (d.topics || []).map((t) =>
      `<button class="topic-item" type="button" data-title="${(t.title || '').replace(/"/g, '&quot;')}">${t.title || ''}${t.why ? `<span class="topic-why">${t.why}</span>` : ''}</button>`).join('');
    list.querySelectorAll('.topic-item').forEach((b) => b.addEventListener('click', () => {
      list.querySelectorAll('.topic-item').forEach((x) => x.classList.remove('active'));
      b.classList.add('active'); $('card-topic').value = b.dataset.title;
    }));
  } catch (e) { st.textContent = e.message; }
});
// 카드 배경이 '업로드'일 때만 파일 선택 노출.
$('card-bg')?.addEventListener('change', (e) => {
  $('card-images').classList.toggle('hidden', e.target.value !== 'upload');
  if (e.target.value !== 'upload') { cardImages = []; $('card-thumbs').innerHTML = ''; }
});
let cardImages = [];
$('card-images').onchange = async (e) => {
  const files = [...e.target.files].slice(0, 12);
  cardImages = []; $('card-thumbs').innerHTML = '';
  for (const f of files) {
    const durl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
    cardImages.push(durl);
    const img = document.createElement('img'); img.src = durl; $('card-thumbs').appendChild(img);
  }
};

// ── 이미지 업로드 ──
$('images').onchange = async (e) => {
  const files = [...e.target.files].slice(0, 20);
  uploadedImages = [];
  $('thumbs').innerHTML = '';
  for (const f of files) {
    const durl = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.readAsDataURL(f);
    });
    uploadedImages.push(durl);
    const img = document.createElement('img');
    img.src = durl;
    $('thumbs').appendChild(img);
  }
  saveFormState();
};

// ── 카테고리 · 목소리 로드 ──
async function loadCategories() {
  const res = await fetch('/api/categories');
  if (!res.ok) return; // 비로그인(401) 등 — 로그인 후 재호출된다.
  const d = await res.json();
  if (!Array.isArray(d.voices) || !Array.isArray(d.presets)) return;

  // 목소리 셀렉트 — 용도 그룹으로(optgroup). 카테고리 고르면 자동 추천이 기본.
  window.__voices = d.voices;
  const useName = { issue: '📰 이슈·미스터리', info: '💡 정보·건강', sell: '🛍️ 판매·리뷰', heal: '🌿 힐링·음식·여행', anime: '🎨 애니·동화·키즈 (밝고 명랑)' };
  const grouped = {};
  for (const v of d.voices) (grouped[v.use[0]] = grouped[v.use[0]] || []).push(v);
  let html = '<option value="">🎯 카테고리 자동 추천</option>';
  for (const key of ['issue', 'info', 'sell', 'heal', 'anime']) {
    if (!grouped[key]) continue;
    html += `<optgroup label="${useName[key]}">`;
    html += grouped[key].map((v) => `<option value="${v.id}">${v.label} (${v.gender})</option>`).join('');
    html += '</optgroup>';
  }
  $('voice').innerHTML = html;
  document.dispatchEvent(new Event('onvideo-auth-ready'));
  // 선택 시 팁 표시
  $('voice').onchange = () => {
    const v = (window.__voices || []).find((x) => x.id === $('voice').value);
    $('voice-state').textContent = v ? v.tip : '';
    saveFormState();
  };

  // 카테고리 그룹별 칩
  const groups = {};
  window.__presets = d.presets;
  for (const p of d.presets) (groups[p.group] = groups[p.group] || []).push(p);
  const wrap = $('categories');
  wrap.innerHTML = '';
  for (const [g, items] of Object.entries(groups)) {
    const box = document.createElement('div');
    box.innerHTML = `<div class="cat-group-title">${g}</div>`;
    const chips = document.createElement('div');
    chips.className = 'cat-chips';
    for (const p of items) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.type = 'button';
      b.dataset.preset = p.id;
      b.textContent = `${p.emoji} ${p.label}`;
      b.onclick = () => {
        document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        b.classList.add('active');
        selectedPreset = p.id;
        // 카테고리 고르면 어울리는 이미지 스타일 자동 선택(애니 카테고리=애니 등). ✨추천 배지도 갱신.
        if (p.recommendStyle) setStyle(p.recommendStyle);
        renderStyleGallery();
        syncCharacterRow();
        saveFormState();
      };
      chips.appendChild(b);
    }
    box.appendChild(chips);
    wrap.appendChild(box);
  }
  // 이미지 스타일 갤러리(느낌 골라쓰기) — 서버 레지스트리(real·anime·칠판·화이트보드·인포·클레이…)
  window.__styles = Array.isArray(d.styles) ? d.styles : [];
  renderStyleGallery();

  restoreFormState(); // 카테고리·목소리가 채워진 뒤 저장된 입력 복원
  loadCharacters();
}

// 스타일 카드 갤러리 렌더(그룹별 + 이름+느낌 + 카테고리 추천 ✨배지). 클릭 시 hidden #image-style 값 세팅.
function renderStyleGallery() {
  const wrap = $('style-gallery');
  if (!wrap || !window.__styles || !window.__styles.length) return;
  const cur = $('image-style') ? $('image-style').value : 'real';
  const preset = (window.__presets || []).find((p) => p.id === selectedPreset);
  const rec = preset && preset.recommendStyle; // 선택한 카테고리가 추천하는 스타일
  wrap.innerHTML = '';
  const groups = {};
  for (const s of window.__styles) (groups[s.group] = groups[s.group] || []).push(s);
  for (const [g, items] of Object.entries(groups)) {
    const title = document.createElement('div');
    title.className = 'cat-group-title';
    title.textContent = g;
    wrap.appendChild(title);
    const grid = document.createElement('div');
    grid.className = 'style-grid';
    for (const s of items) {
      const b = document.createElement('button');
      b.className = 'style-card' + (s.id === cur ? ' active' : '');
      b.type = 'button';
      b.dataset.style = s.id;
      const recTag = s.id === rec ? '<span class="sc-rec">✨추천</span>' : '';
      b.innerHTML = `<span class="sc-name">${s.emoji} ${s.name}${recTag}</span><span class="sc-desc">${s.desc}</span>`;
      b.onclick = () => setStyle(s.id);
      grid.appendChild(b);
    }
    wrap.appendChild(grid);
  }
  updateStyleCurrent();
}
// 스타일 선택 — hidden input 값 세팅 + 카드 하이라이트 + 트리거 라벨 갱신 + 모달 닫기 + change 발생.
function setStyle(id) {
  const inp = $('image-style');
  if (!inp) return;
  inp.value = id;
  document.querySelectorAll('#style-gallery .style-card').forEach((c) => c.classList.toggle('active', c.dataset.style === id));
  updateStyleCurrent();
  inp.dispatchEvent(new Event('change'));
  $('style-modal')?.classList.add('hidden'); // 고르면 팝업 닫기
}
// 폼의 "현재 스타일" 트리거 라벨을 선택값으로 갱신(세로로 안 늘어지게 갤러리는 팝업에만).
function updateStyleCurrent() {
  const el = $('style-current');
  if (!el) return;
  const id = $('image-style') ? $('image-style').value : 'real';
  const s = (window.__styles || []).find((x) => x.id === id);
  el.textContent = s ? `${s.emoji} ${s.name}` : '📷 실사';
}
// 스타일 팝업 열고/닫기(네 UI 취향=기능을 팝업으로 분산).
$('style-open')?.addEventListener('click', () => $('style-modal')?.classList.remove('hidden'));
$('style-close')?.addEventListener('click', () => $('style-modal')?.classList.add('hidden'));
$('style-modal')?.addEventListener('click', (e) => { if (e.target.id === 'style-modal') $('style-modal').classList.add('hidden'); });
// 🌏 등장인물 인종(자동/한국인/외국인) — #ethnicity hidden에 저장, 제작 body가 읽는다.
function setEth(v) {
  const val = ['auto', 'korean', 'western'].includes(v) ? v : 'auto';
  if ($('ethnicity')) $('ethnicity').value = val;
  document.querySelectorAll('#eth-seg .eth-btn').forEach((b) => b.classList.toggle('active', b.dataset.eth === val));
}
document.querySelectorAll('#eth-seg .eth-btn').forEach((b) => b.addEventListener('click', () => { setEth(b.dataset.eth); saveFormState(); }));

// 🎴 카드 작업 내역 — 영상 내역과 완전 분리. 내가 만든 카드(영상·게시물)만 포트폴리오에서 추려 보여줌.
//   제목검색 + 날짜범위 + 페이지네이션(10개/페이지, 가로 페이저).
let chAll = [], chPage = 0; const CH_PER = 10;
async function loadCardHistory() {
  const box = $('card-history');
  if (!box) return;
  try {
    const d = await (await fetch('/api/portfolio', {cache: 'no-store'})).json();
    chAll = (Array.isArray(d.items) ? d.items : [])
      .filter((it) => it.kind === 'mine' && (it.media === 'card' || it.media === 'card-post'));
    renderCardHistory();
  } catch {
    box.innerHTML = '<p class="mini-state">카드 작업 내역을 불러오지 못했어요.</p>';
  }
}
function renderCardHistory() {
  const box = $('card-history'); if (!box) return;
  const q = (($('ch-search') && $('ch-search').value) || '').trim().toLowerCase().replace(/\s+/g, '');
  const from = ($('ch-from') && $('ch-from').value) || '', to = ($('ch-to') && $('ch-to').value) || '';
  const fromT = from ? new Date(from + 'T00:00:00').getTime() : 0;
  const toT = to ? new Date(to + 'T23:59:59').getTime() : Infinity;
  let list = chAll.slice();
  if (q) list = list.filter(it => String(it.title || '').toLowerCase().replace(/\s+/g, '').includes(q));
  list = list.filter(it => { const t = it.createdAt ? new Date(it.createdAt).getTime() : 0; return t >= fromT && t <= toT; });
  if (!list.length) { box.innerHTML = '<p class="mini-state">해당하는 카드가 없어요.</p>'; return; }
  const totalPages = Math.max(1, Math.ceil(list.length / CH_PER));
  if (chPage >= totalPages) chPage = totalPages - 1; if (chPage < 0) chPage = 0;
  const pageItems = list.slice(chPage * CH_PER, chPage * CH_PER + CH_PER);
  const body = pageItems.map((it) => {
    const isPost = it.media === 'card-post';
    const badge = isPost ? '🖼 카드 게시물' : '🎬 카드 영상';
    const yt = it.youtubeUrl ? ' <span class="badge">YT</span>' : '';
    const ig = it.instagramUrl ? ' <span class="badge">IG</span>' : '';
    const when = it.createdAt ? new Date(it.createdAt).toLocaleString('ko-KR') : '';
    const action = isPost
      ? `<a class="ghost-btn small" href="/voices?tab=pf" target="_blank" rel="noopener">📂 포트폴리오</a>`
      : `<a class="ghost-btn small" href="${esc2(it.video)}" download="${esc2(it.title)}.mp4">⬇ 다운로드</a>`;
    return `<div class="history-item" data-card-id="${esc2(it.id)}" data-title="${esc2(it.title)}" data-media="${esc2(it.media)}"><span><strong>${esc2(it.title)}</strong><small>${esc2(when)} · ${badge}${yt}${ig}</small></span><span class="hi-actions"><button type="button" class="ghost-btn small" data-card-edit="${esc2(it.id)}">✏️ 수정</button><button type="button" class="ghost-btn small" data-reset="${esc2(it.id)}">⟳ 다시 세팅</button>${action}</span></div>`;
  }).join('');
  let pager = '';
  if (totalPages > 1) {
    const nums = [];
    for (let i = 0; i < totalPages; i++) { if (i === 0 || i === totalPages - 1 || (i >= chPage - 2 && i <= chPage + 2)) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…'); }
    pager = `<div class="arc-pager" style="margin-top:12px"><button type="button" class="arc-pg nav ch-pg" data-p="${Math.max(0, chPage - 1)}" ${chPage === 0 ? 'disabled' : ''}>◀</button>${nums.map(n => n === '…' ? '<span class="arc-pg dots">…</span>' : `<button type="button" class="arc-pg ch-pg ${n === chPage ? 'active' : ''}" data-p="${n}">${n + 1}</button>`).join('')}<button type="button" class="arc-pg nav ch-pg" data-p="${Math.min(totalPages - 1, chPage + 1)}" ${chPage >= totalPages - 1 ? 'disabled' : ''}>▶</button></div>`;
  }
  box.innerHTML = body + pager;
  box.querySelectorAll('.ch-pg[data-p]').forEach(b => b.onclick = () => { chPage = Number(b.dataset.p); renderCardHistory(); });
}
$('card-history-refresh')?.addEventListener('click', () => loadCardHistory());
(() => { let t = null; $('ch-search')?.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { chPage = 0; renderCardHistory(); }, 200); });
  $('ch-from')?.addEventListener('change', () => { chPage = 0; renderCardHistory(); });
  $('ch-to')?.addEventListener('change', () => { chPage = 0; renderCardHistory(); }); })();

// 카드 작업 내역 클릭 → 그 카드를 만든 설정으로 폼 '다시 세팅'(영상 작업내역처럼 다시 만들 수 있게).
$('card-history')?.addEventListener('click', (e) => {
  const edit = e.target.closest('[data-card-edit]');
  if (edit) { openCardEditModal(edit.dataset.cardEdit); return; }
  const btn = e.target.closest('[data-reset]');
  if (!btn) return;
  const row = btn.closest('[data-card-id]');
  applyCardSettings(btn.dataset.reset, row?.dataset.title || '', row?.dataset.media || '');
});

// 카드 수정 모달 — 저장된 대본을 카드별 필드로 보여주고, 고쳐서 재렌더(에너지바+폭죽).
async function openCardEditModal(projectId) {
  let info = {};
  try { info = await (await fetch('/api/card/edit-info/' + encodeURIComponent(projectId))).json(); } catch {}
  if (!info || info.editable !== true) { alert(info && info.reason ? info.reason : '이 카드는 아직 수정을 지원하지 않아요.'); return; }
  const cards = Array.isArray(info.cards) ? info.cards : [];
  // 카드 타입별로 '채워진 필드'만 입력칸으로 노출(빈 필드는 안 보이게 깔끔히).
  const FIELDS = [['badge','뱃지'],['big','큰 글자'],['small','윗줄'],['title','제목'],['number','숫자'],['unit','단위'],['body','본문'],['before','전(before)'],['after','후(after)'],['wrong','실수'],['right','해결']];
  const cardHtml = cards.map((c, i) => {
    const rows = FIELDS.filter(([k]) => c[k] != null && c[k] !== '').map(([k, label]) =>
      `<label class="field-label" style="margin-top:6px">${label}</label><input class="input cde-f" data-i="${i}" data-k="${k}" value="${esc2(c[k])}">`).join('');
    const items = Array.isArray(c.items) && c.items.length
      ? `<label class="field-label" style="margin-top:6px">항목(줄바꿈 구분)</label><textarea class="input cde-items" data-i="${i}" rows="${Math.min(6,c.items.length+1)}">${esc2(c.items.join('\n'))}</textarea>` : '';
    return `<div style="border:1px solid var(--line,#ddd);border-radius:12px;padding:12px;margin-top:10px"><b style="font-size:13px;opacity:.7">${i+1}. ${esc2(c.type||'')}</b>${rows}${items}</div>`;
  }).join('');
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;inset:0;background:rgba(8,8,12,.82);backdrop-filter:blur(12px);display:flex;align-items:center;justify-content:center;padding:20px;z-index:60';
  box.innerHTML = `<div style="background:var(--card,#fff);color:var(--text,#111);border-radius:18px;padding:20px;max-width:520px;width:100%;max-height:88vh;overflow:auto;box-shadow:0 24px 70px rgba(0,0,0,.5)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2 style="margin:0;font-size:18px">✏️ 카드 수정</h2><button data-x="c" style="border:none;background:none;font-size:22px;cursor:pointer;color:inherit">✕</button></div>
    <p class="mini-state">카드 문구를 고쳐서 다시 만들어요(1~3분). 배경·디자인·목소리는 그대로 유지돼요.</p>
    ${cardHtml}
    <button id="cde-save" class="primary-btn" style="margin-top:14px;width:100%">💾 저장하고 다시 만들기</button>
    <div id="cde-energy-wrap" style="display:none;margin-top:12px"><div style="height:12px;border-radius:8px;background:rgba(0,0,0,.08);overflow:hidden"><div id="cde-energy" style="height:100%;width:6%;border-radius:8px;background:linear-gradient(90deg,var(--teal,#12a998),var(--purple,#7c5cff));transition:width .4s"></div></div><p id="cde-energy-label" class="mini-state" style="margin-top:6px"></p></div>
    <p id="cde-msg" class="mini-state"></p></div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.onclick = ev => { if (ev.target === box || ev.target.closest('[data-x="c"]')) close(); };
  box.querySelector('#cde-save').onclick = async (ev) => {
    const btn = ev.target; btn.disabled = true; btn.textContent = '저장 중…';
    try {
      // 수정 폼 → cards 재구성(원본 복제 후 입력칸 반영).
      const edited = cards.map(c => ({...c}));
      box.querySelectorAll('.cde-f').forEach(el => { edited[+el.dataset.i][el.dataset.k] = el.value; });
      box.querySelectorAll('.cde-items').forEach(el => { edited[+el.dataset.i].items = el.value.split('\n').map(s => s.trim()).filter(Boolean); });
      const resp = await fetch('/api/card/re-render', {method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({projectId, cards: edited})});
      const d = await resp.json();
      if (!resp.ok || d.error) throw new Error(d.error || ('서버 오류 ' + resp.status));
      if (!d.id) throw new Error('재렌더 작업 ID를 못 받았어요.');
      box.querySelector('#cde-energy-wrap').style.display = 'block';
      box.querySelector('#cde-msg').textContent = '';
      pollCardReRender(d.id, box, close);
    } catch (e) { box.querySelector('#cde-msg').textContent = '실패: ' + e.message; btn.disabled = false; btn.textContent = '💾 저장하고 다시 만들기'; }
  };
}
function pollCardReRender(id, box, closeModal) {
  const setE = (pct, label) => { const f = box.querySelector('#cde-energy'); if (f) f.style.width = Math.min(99, pct) + '%'; const l = box.querySelector('#cde-energy-label'); if (l) l.textContent = Math.round(Math.min(99, pct)) + '% · ' + (label || ''); };
  const curE = () => parseFloat((box.querySelector('#cde-energy') || {}).style?.width) || 0;
  const es = new EventSource('/api/progress?id=' + id);
  es.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.log) {
      if (/배경|이미지/.test(m.log)) setE(Math.max(curE(), 35), '🖼 배경 만드는 중…');
      else if (/나레이션|음성/.test(m.log)) setE(Math.max(curE(), 55), '🎙 음성 만드는 중…');
      else if (/렌더|합성|완성/.test(m.log)) setE(Math.max(curE(), 75), '🎬 카드 만드는 중…');
      else setE(Math.max(curE() + 1, 12), '다시 만드는 중…');
    }
    if (m.done) {
      es.close();
      if (m.error) { box.querySelector('#cde-msg').textContent = '실패: ' + m.error; const s = box.querySelector('#cde-save'); if (s) { s.disabled = false; s.textContent = '💾 저장하고 다시 만들기'; } return; }
      setE(100, '완성! 🎉');
      try { cardCelebrate(); } catch {}
      loadCardHistory();
      setTimeout(() => { if (closeModal) closeModal(); }, 1400);
    }
  };
  es.onerror = () => es.close();
}
// 저장된 카드 설정(projectId별)을 폼에 복원. 없으면 제목·출력종류만이라도 채워 다시 만들 수 있게.
function applyCardSettings(id, title, media) {
  setMode('card');
  let body = null;
  try { body = JSON.parse(localStorage.getItem('onvideo-card-' + id) || 'null'); } catch {}
  if (!body) body = {topic: title, output: media === 'card-post' ? 'post' : 'video'};
  if ($('card-topic')) $('card-topic').value = body.topic || title || '';
  if (body.count && $('card-count')) $('card-count').value = body.count;
  setCardOutput(body.output || (media === 'card-post' ? 'post' : 'video'));
  if (body.bg && $('card-bg')) { $('card-bg').value = body.bg; $('card-bg').dispatchEvent(new Event('change')); }
  if ($('card-narration') && typeof body.narration === 'boolean') $('card-narration').checked = body.narration;
  if ($('card-bgm') && typeof body.bgm === 'boolean') $('card-bgm').checked = body.bgm;
  if (body.motion && $('card-motion')) $('card-motion').value = body.motion;
  if (body.cardTheme && $('card-theme')) $('card-theme').value = body.cardTheme;
  if (body.voice != null && $('voice')) $('voice').value = body.voice;
  if (body.imageStyle) setStyle(body.imageStyle);
  if (body.ethnicity) setEth(body.ethnicity);
  if (body.presetId) {
    selectedPreset = body.presetId;
    const chip = document.querySelector('.chip[data-preset="' + body.presetId + '"]');
    if (chip) { document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active')); chip.classList.add('active'); }
  }
  saveFormState();
  window.scrollTo({top: 0, behavior: 'smooth'});
}

// ── 캐릭터 풀(애니 주인공) ──
async function loadCharacters() {
  const sel = $('character-select');
  if (!sel) return;
  try {
    const d = await (await fetch('/api/characters', {cache: 'no-store'})).json();
    const cur = sel.value;
    sel.innerHTML = '<option value="">🎲 랜덤 (이야기에 맞게 매번 새 캐릭터)</option>' +
      (d.characters || []).map((c) => `<option value="${c.id}">${c.emoji} ${c.name}</option>`).join('');
    if (cur) sel.value = cur;
    updateCharacterThumb();
  } catch {}
}
function updateCharacterThumb() {
  const sel = $('character-select'), thumb = $('character-thumb');
  if (!sel || !thumb) return;
  if (sel.value) { thumb.src = `/api/characters/${encodeURIComponent(sel.value)}/image`; thumb.style.display = ''; }
  else thumb.style.display = 'none';
}
// 애니일 때만 캐릭터 선택 노출
function syncCharacterRow() {
  const row = $('character-row');
  if (row) row.style.display = ($('image-style')?.value === 'anime') ? 'flex' : 'none';
}
$('image-style')?.addEventListener('change', () => { syncCharacterRow(); saveFormState(); });
$('character-select')?.addEventListener('change', () => { updateCharacterThumb(); saveFormState(); });
$('character-new')?.addEventListener('click', async () => {
  const name = prompt('캐릭터 이름? (예: 토끼 몽이)');
  if (name === null) return;
  const description = prompt('캐릭터 생김새를 적어주세요\n(예: 곱슬머리 7살 남자아이, 파란 멜빵바지, 환하게 웃는)');
  if (!description || !description.trim()) return;
  const btn = $('character-new'); const old = btn.textContent;
  btn.disabled = true; btn.textContent = '만드는 중…';
  try {
    const r = await fetch('/api/characters', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name, description})});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '생성 실패');
    await loadCharacters();
    $('character-select').value = d.id; updateCharacterThumb(); saveFormState();
  } catch (e) { alert(e.message); }
  finally { btn.disabled = false; btn.textContent = old; }
});

// 목소리 미리듣기는 '🎙 목소리 듣기' 탭(/voices)으로 분리됨 — 생성화면은 선택만.

// ── 영상 생성 ──
$('generate').onclick = async () => {
  let endpoint, body;
  if (mode === 'card') {
    const topic = $('card-topic').value.trim();
    if (!topic) { alert('카드뉴스 주제를 입력하세요.'); return; }
    const bg = $('card-bg').value;
    if (bg === 'upload' && !cardImages.length) { alert('배경으로 쓸 이미지를 올리거나 다른 배경을 고르세요.'); return; }
    endpoint = '/api/generate-cards';
    body = {
      topic,
      count: Number($('card-count').value),
      bg,
      images: bg === 'upload' ? cardImages : undefined,
      narration: $('card-narration').checked,
      bgm: $('card-bgm').checked,
      presetId: selectedPreset,
      voice: $('voice').value,
      imageStyle: $('image-style') ? $('image-style').value : 'real',
      ethnicity: $('ethnicity') ? $('ethnicity').value : 'auto',
    };
  } else if (mode === 'auto' || mode === 'topic') {
    // 주제 추천 모드도 링크 대신 주제를 /api/generate로 보냄(url 자리에 주제).
    const url = mode === 'topic' ? $('topic-input').value.trim() : $('url').value.trim();
    if (!url) { alert(mode === 'topic' ? '주제를 입력하거나 추천에서 고르세요.' : '링크를 입력하세요.'); return; }
    endpoint = '/api/generate';
    body = {
      url,
      duration: Number($('duration').value),
      presetId: selectedPreset,
      voice: $('voice').value,
      quality: $('quality').value,
      imageStyle: $('image-style') ? $('image-style').value : 'real',
      ethnicity: $('ethnicity') ? $('ethnicity').value : 'auto',
      aiClips: Number($('aiClips').value),
      autoShutdown: $('auto-shutdown') ? $('auto-shutdown').checked : true,
      narration: $('v-narration') ? $('v-narration').checked : true,
      bgm: $('v-bgm') ? $('v-bgm').checked : true,
      font: $('font') ? $('font').value : 'Black Han Sans',
    };
  } else {
    if (!uploadedImages.length) { alert('이미지를 넣어주세요.'); return; }
    endpoint = '/api/generate-manual';
    body = {
      images: uploadedImages,
      keywords: $('keywords').value.trim(),
      facts: $('facts').value.trim(),
      duration: Number($('duration').value),
      presetId: selectedPreset,
      voice: $('voice').value,
      font: $('font') ? $('font').value : 'Black Han Sans',
    };
  }
  lastGen = {endpoint, body}; saveLastGen(); // ★같은 설정으로 다시/재시작용
  $('generate').disabled = true;
  $('progress-block').classList.remove('hidden');
  $('result-block').classList.add('hidden');
  hideGenControls();
  $('log').textContent = '';

  let id;
  try {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    id = d.id;
  } catch (e) {
    addLog('[실패] ' + e.message, 'fail');
    $('generate').disabled = false;
    showGenStopped();
    return;
  }

  // SSE 진행로그 — 화면 내렸다 와도 이어지게 재연결 지원.
  attachProgress(id, true);
};

// 카드 출력 형태 토글(영상/게시물).
let cardOutput = 'video';
function setCardOutput(o) {
  cardOutput = o;
  $('card-out-video').classList.toggle('active', o === 'video');
  $('card-out-post').classList.toggle('active', o === 'post');
  // 게시물은 오디오(나레이션·BGM) 불필요 → 숨김.
  $('card-audio-row').classList.toggle('hidden', o === 'post');
  $('card-audio-hint').classList.toggle('hidden', o === 'post');
  $('card-out-hint').textContent = o === 'post'
    ? '카드별 이미지 여러 장 → 인스타 게시물(손가락으로 넘기는 카드뉴스)로 올려요.'
    : '자동으로 넘어가는 세로 영상 1개 → 릴스/쇼츠에 올려요.';
}
$('card-out-video')?.addEventListener('click', () => { setCardOutput('video'); saveFormState(); });
$('card-out-post')?.addEventListener('click', () => { setCardOutput('post'); saveFormState(); });

// ── 카드뉴스 생성(studio.js의 generate가 버튼을 덮으므로, 카드 모드는 이 함수로 처리) ──
let cardPlanBody = null, cardEditStoryboard = null;
// 🛍 쇼핑 쇼츠는 상단 네비 독립 탭(/shop)으로 분리됨 — 카드뉴스 탭은 순수 주제 기반 카드만 만든다.

window.startCardGen = async function () {
  const topic = $('card-topic').value.trim();
  if (!topic) { alert('카드뉴스 주제를 입력하세요.'); return; }
  const bg = $('card-bg').value;
  if (bg === 'upload' && !cardImages.length) { alert('배경으로 쓸 이미지를 올리거나 다른 배경을 고르세요.'); return; }
  const body = {
    topic, count: Number($('card-count').value), output: cardOutput, bg,
    images: (bg === 'upload') ? cardImages : undefined,
    narration: $('card-narration').checked, bgm: $('card-bgm').checked,
    presetId: selectedPreset, voice: $('voice').value,
    imageStyle: $('image-style') ? $('image-style').value : 'real',
    motion: $('card-motion') ? $('card-motion').value : 'auto',
    cardTheme: $('card-theme') ? $('card-theme').value : 'light',
    font: $('font') ? $('font').value : '', // 제목 폰트(모든 탭 공통)
  };
  cardPlanBody = body;
  // 1단계: 대본만 생성 → 편집(렌더 전에 문구 수정). 이미지·디자인은 제작 때 자동.
  const ed = $('card-editor');
  $('generate').disabled = true;
  if (ed) { ed.classList.remove('hidden'); ed.innerHTML = '<p class="mini-state">카드 대본 만드는 중… ✍️</p>'; ed.scrollIntoView({behavior: 'smooth', block: 'start'}); }
  try {
    const r = await fetch('/api/card-plan', {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({topic, count: body.count, presetId: body.presetId, imageStyle: body.imageStyle})});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '대본 생성 실패');
    renderCardEditor(d.storyboard);
  } catch (e) {
    if (ed) ed.innerHTML = `<p class="mini-state">대본 생성 실패: ${esc2(e.message)}</p>`;
  } finally { $('generate').disabled = false; }
};
const CARD_TYPE_NAME = {cover: '표지', number: '큰 숫자', list: '리스트', quote: '인용', compare: '비교', fix: '실수vs해결', body: '본문', closing: '마무리', checklist: '체크리스트', step: '단계', qa: 'Q&A', stat: '통계'};
const CARD_EDIT_FIELDS = [['badge', '뱃지'], ['big', '큰 제목'], ['small', '작은 윗줄'], ['number', '숫자'], ['unit', '단위'], ['title', '제목'], ['before', '전(Before)'], ['after', '후(After)'], ['wrong', '흔한 실수'], ['right', '올바른 방법'], ['body', '본문']];
// 카드 대본 편집 화면 렌더(타입별로 있는 문구만 수정 가능하게).
function renderCardEditor(sb) {
  cardEditStoryboard = sb;
  const ed = $('card-editor'); if (!ed || !sb) return;
  const cardsHtml = (sb.cards || []).map((c, i) => {
    const fields = CARD_EDIT_FIELDS.filter(([k]) => c[k] != null && c[k] !== '').map(([k, label]) => {
      const val = esc2(c[k]);
      return k === 'body'
        ? `<label class="ce-field"><span>${label}</span><textarea data-ci="${i}" data-ck="${k}" rows="2">${val}</textarea></label>`
        : `<label class="ce-field"><span>${label}</span><input data-ci="${i}" data-ck="${k}" value="${val}" /></label>`;
    }).join('');
    const itemsHtml = Array.isArray(c.items) && c.items.length
      ? `<label class="ce-field"><span>리스트(줄바꿈으로 구분)</span><textarea data-ci="${i}" data-ck="items" rows="${c.items.length}">${esc2(c.items.join('\n'))}</textarea></label>` : '';
    return `<div class="ce-card"><div class="ce-type">${i + 1}. ${CARD_TYPE_NAME[c.type] || c.type}</div>${fields}${itemsHtml}</div>`;
  }).join('');
  ed.innerHTML = `<div class="modal-head"><h3 class="block-title">✍️ 카드 대본 편집</h3><span class="badge">${(sb.cards || []).length}장</span></div>
    <p class="hint">문구를 고친 뒤 제작하세요. 이미지·디자인·배경음악은 제작할 때 자동으로 입혀져요.</p>
    ${cardsHtml}
    <button id="card-make" class="primary-btn" type="button" style="margin-top:14px">✅ 이대로 카드 제작</button>`;
  $('card-make').onclick = () => { if (cardPlanBody) runCardGen({...cardPlanBody, storyboard: collectCardEditor()}); };
  ed.scrollIntoView({behavior: 'smooth', block: 'start'});
}
// 편집 입력값을 대본 객체로 되모으기(type·accent·visualPrompt 등은 원본 유지).
function collectCardEditor() {
  const sb = JSON.parse(JSON.stringify(cardEditStoryboard));
  document.querySelectorAll('#card-editor [data-ci]').forEach((el) => {
    const i = Number(el.dataset.ci), k = el.dataset.ck;
    if (!sb.cards[i]) return;
    if (k === 'items') sb.cards[i].items = el.value.split('\n').map((s) => s.trim()).filter(Boolean);
    else sb.cards[i][k] = el.value;
  });
  return sb;
}
// ★이어서 다시 만들기 — 마지막 카드 생성 설정을 저장(새로고침에도)해두고, 멈추거나 실패하면 그대로 재생성.
//   (카드는 영상 studio처럼 '완료단계부터'가 아니라, 같은 설정으로 다시 돌리는 방식)
function saveLastCardBody(body) { try { localStorage.setItem('onvideo-lastcard', JSON.stringify(body)); } catch {} }
function loadLastCardBody() { try { return JSON.parse(localStorage.getItem('onvideo-lastcard') || 'null'); } catch { return null; } }
async function runCardGen(body) {
  saveLastCardBody(body);
  lastGen = {endpoint: '/api/generate-cards', body}; saveLastGen(); // ★공통 '다시/재시작'용
  $('card-editor')?.classList.add('hidden'); // 제작 시작하면 편집창 닫기
  $('progress-block').classList.remove('hidden');
  $('result-block').classList.add('hidden');
  $('post-result').classList.add('hidden');
  hideGenControls();
  if ($('log')) $('log').textContent = '';
  const en = $('card-energy'); if (en) en.classList.add('anim');
  cardPct = 0; cardStartTs = Date.now(); cardJobStart = null;
  try {
    const r = await fetch('/api/generate-cards', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '실패');
    attachProgress(d.id, true);
  } catch (e) { addLog('[실패] ' + e.message, 'fail'); showGenStopped(); }
}

// ── 제작 제어(영상·카드 공통): 중단 / 같은 설정으로 다시 / 취소하고 처음부터 (하이라이트와 동일 UX) ──
let lastGen = null;
function saveLastGen() { try { localStorage.setItem('onvideo-lastgen', JSON.stringify(lastGen)); } catch {} }
function loadLastGen() { if (lastGen) return lastGen; try { lastGen = JSON.parse(localStorage.getItem('onvideo-lastgen') || 'null'); } catch {} return lastGen; }
function hideGenControls() { ['gen-stop', 'gen-resume', 'gen-reset'].forEach((x) => $(x)?.classList.add('hidden')); }
// 끝/중단/실패 공통: 중단 숨기고 '다시'(설정 있을 때)+'취소'를 보여준다.
function showGenStopped() {
  $('gen-stop')?.classList.add('hidden');
  if (loadLastGen()) $('gen-resume')?.classList.remove('hidden');
  $('gen-reset')?.classList.remove('hidden');
}
// 진행 연결만 즉시 끊어 UI를 풀어준다(서버 작업은 중단요청으로 알아서 멈춤).
function detachGenJob() {
  if (curES) { try { curES.close(); } catch {} curES = null; }
  curJobId = null; try { localStorage.removeItem('onvideo-genjob'); } catch {}
  clearTimeout(cardTimer);
  $('generate').disabled = false;
  $('gen-stop')?.classList.add('hidden');
}
// 같은 설정으로 다시(처음부터 재생성) — 영상·카드·수동 공통.
async function rerunLastGen() {
  const g = loadLastGen(); if (!g) return;
  $('progress-block').classList.remove('hidden');
  $('result-block').classList.add('hidden');
  $('post-result')?.classList.add('hidden');
  hideGenControls();
  if ($('log')) $('log').textContent = '';
  const en = $('card-energy'); if (en) en.classList.add('anim');
  try {
    const r = await fetch(g.endpoint, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(g.body)});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '실패');
    attachProgress(d.id, true);
  } catch (e) { addLog('[실패] ' + e.message, 'fail'); showGenStopped(); }
}
$('gen-resume')?.addEventListener('click', rerunLastGen);
$('gen-stop')?.addEventListener('click', async () => {
  const jid = curJobId; if (!jid) return;
  if (!confirm('지금 만들던 걸 중단할까요? (바로 멈춥니다)')) return;
  try { await fetch('/api/generate/cancel', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: jid})}); } catch {}
  detachGenJob();
  addLog('⏹ 중단했습니다. 같은 설정으로 다시 하거나, 취소하고 처음부터 할 수 있어요.', 'fail');
  setCardEnergy(cardPct, '중단됨'); const f = $('card-energy'); if (f) f.classList.remove('anim');
  showGenStopped();
});
$('gen-reset')?.addEventListener('click', () => {
  if (curJobId) { try { fetch('/api/generate/cancel', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id: curJobId})}); } catch {} }
  detachGenJob();
  hideGenControls();
  $('progress-block').classList.add('hidden');
  $('result-block').classList.add('hidden');
  $('post-result')?.classList.add('hidden');
  if ($('log')) $('log').textContent = '';
});
// 게시물 결과 렌더(이미지 그리드 + ZIP).
window.showPostResult = function (title, images, zip, projectId) {
  $('post-result').classList.remove('hidden');
  $('post-title').textContent = title || '';
  $('post-grid').innerHTML = (images || []).map((rel, i) =>
    `<div class="post-card"><img src="/api/card-img/${encodeURIComponent(rel)}" alt="카드 ${i + 1}" /><span>${i + 1}</span></div>`).join('');
  if (zip) { $('post-zip').href = '/api/cards-zip/' + zip; $('post-zip').classList.remove('hidden'); }
  else $('post-zip').classList.add('hidden');
  cardUpId = projectId || null;
  $('cp-actions').classList.toggle('hidden', !cardUpId);
};

// ── 진행 로그 SSE(재연결 가능) — 화면 내림/백그라운드로 끊겨도 복귀 시 자동 이어짐 ──
//   제작은 서버에서 계속 돌고, /api/progress는 재접속 시 그동안의 로그를 처음부터 다시 준다.
let curJobId = null, curES = null, reconnTries = 0, logJobId = null, logCount = 0, shownDoneId = null;
// ── 카드 진행 UX(영상과 동일): 경과시간 ⏱ · 에너지바 · 완성 폭죽 ──
let cardStartTs = 0, cardTimer = null, cardPct = 0, cardJobStart = null;
function cardElapsedText() { if (!cardStartTs) return ''; const s = Math.floor((Date.now() - cardStartTs) / 1000); const m = Math.floor(s / 60); return '⏱ ' + (m ? m + '분 ' : '') + (s % 60) + '초'; }
function cardTick() { clearTimeout(cardTimer); const n = $('card-elapsed'); if (!n) return; n.textContent = cardElapsedText(); cardTimer = setTimeout(cardTick, 1000); }
let cardLabel = '시작하는 중…';
function setCardEnergy(pct, label) {
  cardPct = Math.max(cardPct, Math.round(pct));
  if (label) cardLabel = label;
  const f = $('card-energy'); if (f) f.style.width = cardPct + '%';
  const l = $('card-energy-label'); if (l) l.textContent = cardPct + '% · ' + cardLabel; // ★영상처럼 퍼센트 표시
}
function cardEnergyFromLog(line) {
  const ph = $('card-phase'); const set = (t) => { if (ph) ph.textContent = t; };
  const im = line.match(/\[배경 (\d+)\/(\d+)\]/) || line.match(/카드 (\d+)\/(\d+) 이미지/);
  if (/\[대본\]/.test(line)) { setCardEnergy(14, '대본 짜는 중…'); set('대본'); }
  else if (/\[디자인\]/.test(line)) { setCardEnergy(18, '디자인 고르는 중…'); set('디자인'); }
  else if (im) { const i = +im[1], N = +im[2]; setCardEnergy(Math.round(20 + (i / N) * 48), `이미지 ${i}/${N} 만드는 중…`); set('이미지'); }
  else if (/\[음성\]/.test(line)) { setCardEnergy(74, '나레이션 만드는 중…'); set('나레이션'); }
  else if (/\[BGM\]/.test(line)) { setCardEnergy(80, '배경음악 만드는 중…'); set('배경음악'); }
  else if (/\[렌더\]/.test(line)) { setCardEnergy(88, '영상 합치는 중…'); set('렌더'); }
  else if (/\[게시물\]/.test(line)) { setCardEnergy(90, '카드 이미지 만드는 중…'); set('게시물'); }
  else if (/\[저장\]/.test(line)) { setCardEnergy(95, '클라우드 저장 중…'); set('저장'); }
}
function cardCelebrate() {
  const c = document.createElement('div'); c.className = 'confetti';
  const colors = ['#17b5a4', '#7c5cff', '#ff4d8d', '#FFE24B', '#ff8a5c', '#4fe0d0'];
  for (let i = 0; i < 90; i++) { const bit = document.createElement('i'); bit.style.left = Math.random() * 100 + '%'; bit.style.background = colors[i % colors.length]; bit.style.animationDelay = (Math.random() * 0.5).toFixed(2) + 's'; bit.style.animationDuration = (2.2 + Math.random() * 1.3).toFixed(2) + 's'; c.appendChild(bit); }
  document.body.appendChild(c); setTimeout(() => c.remove(), 4200);
}
function attachProgress(id, freshLog) {
  curJobId = id;
  try { localStorage.setItem('onvideo-genjob', id); } catch {}
  if (curES) { try { curES.close(); } catch {} curES = null; }
  // ★로그는 '다른 작업'으로 바뀔 때만 비운다. 같은 작업 재연결에선 절대 지우지 않고(서버가 처음부터
  //   전체를 재전송하므로) 아래 recv 카운터로 중복만 걸러 이어붙인다 → 끊김/재연결에도 로그가 안 사라진다.
  //   (freshLog 인자는 더 이상 로그 삭제에 쓰지 않는다. 테리 지시: 로그는 수동 초기화 전엔 절대 사라지면 안 됨.)
  //   단 하이라이트 모드는 생성 전 프론트 로그(검색·선택)를 이미 쌓아놨으므로 비우지 않고 이어붙인다.
  if (id !== logJobId) { logJobId = id; logCount = 0; if ($('log')) $('log').textContent = ''; }
  // 새 작업이면 경과시간·진행률 리셋(재연결이면 유지).
  if (cardJobStart !== id) { cardJobStart = id; cardStartTs = Date.now(); cardPct = 0; setCardEnergy(6, '시작하는 중…'); }
  $('progress-block').classList.remove('hidden');
  $('generate').disabled = true;
  // 진행 중 — '지금 중단'만 노출(다시/취소는 끝난 뒤).
  $('gen-stop')?.classList.remove('hidden');
  $('gen-resume')?.classList.add('hidden');
  $('gen-reset')?.classList.add('hidden');
  cardTick();
  let recv = 0; // 이번 연결에서 받은 로그 줄 수 — logCount 이하(이미 표시됨)는 건너뛴다.
  const es = new EventSource('/api/progress?id=' + id);
  curES = es;
  es.onmessage = (ev) => {
    reconnTries = 0;
    const m = JSON.parse(ev.data);
    if (m.log) {
      recv++;
      if (recv > logCount) { // 새 줄만 추가(로그 유실·중복 둘 다 방지)
        addLog(m.log, m.log.includes('[완료]') ? 'done' : m.log.includes('[실패]') ? 'fail' : '');
        cardEnergyFromLog(m.log);
        // 영화 GPU가 켜지거나(생성 시작) 꺼질 때(팟 종료) 상단 배지를 바로 갱신해 과금상태를 눈에 보이게.
        if (/영화|GPU|팟/.test(m.log)) refreshRunpod();
        logCount = recv;
      }
    }
    if (m.done) {
      es.close(); curES = null; curJobId = null;
      shownDoneId = id; // 이 결과는 이 기기에서 이미 표시함 → syncCurrentJob 중복표시 방지
      clearTimeout(cardTimer);
      refreshRunpod(); // 작업 끝났으니 GPU가 꺼졌는지(자동종료) 배지로 바로 확인시켜준다.
      try { localStorage.removeItem('onvideo-genjob'); } catch {}
      $('generate').disabled = false;
      $('gen-stop')?.classList.add('hidden');
      if (m.error) { setCardEnergy(cardPct, m.error.includes('중단') ? '중단됨' : '실패'); }
      else {
        cardPct = 100; setCardEnergy(100, '완성! 🎉'); const f = $('card-energy'); if (f) f.classList.remove('anim');
        cardCelebrate();
      }
      showGenStopped(); // 성공·실패·중단 공통: 같은 설정으로 다시 / 취소하고 처음부터 노출
      if (m.kind === 'post') { if (window.showPostResult) window.showPostResult(m.title, m.images, m.zip, m.projectId); }
      else if (m.file) showResult(m.file, m.title, m.projectId);
      if (!m.error) {
        // 이 카드를 만든 설정을 projectId로 저장 → 작업 내역에서 '다시 세팅'으로 복원.
        if (m.projectId) { try { const lb = loadLastCardBody(); if (lb) localStorage.setItem('onvideo-card-' + m.projectId, JSON.stringify(lb)); } catch {} }
        loadCardHistory(); // 완성된 카드가 카드 작업 내역에 바로 뜨게
      }
    }
  };
  es.onerror = () => {
    es.close(); if (curES === es) curES = null;
    if (curJobId === id && reconnTries < 12) {
      reconnTries++;
      setTimeout(() => { if (curJobId === id && !curES) attachProgress(id, true); }, 2500);
    } else if (curJobId === id) {
      // 재연결을 여러 번 실패 — 서버에 작업이 없음(배포로 인한 재시작 등)일 수 있다.
      // ★조용히 멈추지 않는다: 로그는 그대로 두고(절대 안 지움) 상황을 명확히 알린다.
      curJobId = null; try { localStorage.removeItem('onvideo-genjob'); } catch {}
      $('generate').disabled = false;
      $('gen-stop')?.classList.add('hidden');
      clearTimeout(cardTimer);
      addLog('[연결 끊김] 진행 연결이 끊겼습니다(서버 업데이트·네트워크 등). 제작이 서버에서 완료됐을 수도 있으니 작업 내역을 확인하거나 다시 시작해 주세요. (로그는 유지됩니다)', 'fail');
      showGenStopped();
    }
  };
}
// 화면 복귀 시 끊겼던 연결 재개
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && curJobId && !curES) { reconnTries = 0; attachProgress(curJobId, true); }
});
// 🔆 제작 진행 상태만 통합 매니저(wake.js)에 신고 — 화면 꺼짐 방지는 wake.js가 전담(편집·수정 모달·장시간 작업 자동 포함).
function _wakeSync() { try { if (window.OnVideoWake) curJobId ? OnVideoWake.on('job') : OnVideoWake.off('job'); } catch {} }
setInterval(_wakeSync, 3000);
document.addEventListener('visibilitychange', _wakeSync);
// 페이지 다시 열었을 때 진행 중이던 작업 자동 복원 + (없으면) 서버의 현재 진행 작업에 붙어 모바일↔PC 실시간 공유
async function syncCurrentJob() {
  if (curJobId || curES) return; // 이미 보고 있으면 패스
  try {
    const local = localStorage.getItem('onvideo-genjob');
    if (local) { attachProgress(local, true); return; }
    const r = await fetch('/api/jobs/current');
    if (!r.ok) return;
    const d = await r.json();
    // ★이 탭(영상 만들기)이 담당하는 작업만 붙는다 = video/post. 하이라이트·재창작(remake)은 하이라이트 페이지가 담당하므로
    //   여기서 가로채면 안 된다(가로채면 재창작이 엉뚱한 탭에서 영상카드로 떠버림). 진행·완성 둘 다 kind로 거른다.
    const mineKind = (k) => !k || k === 'video' || k === 'post';
    if (d.id && mineKind(d.kind)) { attachProgress(d.id, true); return; } // 다른 기기가 시작한 '영상/게시물' 작업만 이어 봄
    // ★다른 기기에서 방금 완성된 결과를 이 기기에도 표시(PC↔모바일 완성본 연동, 한 번만).
    if (d.done && d.done.id && d.done.id !== shownDoneId && mineKind(d.done.kind)) {
      shownDoneId = d.done.id;
      if (d.done.kind === 'post') { if (window.showPostResult) window.showPostResult(d.done.title, d.done.images, d.done.zip, d.done.projectId); }
      else if (d.done.file) showResult(d.done.file, d.done.title, d.done.projectId, false);
    }
  } catch {}
}
syncCurrentJob();
// ★유휴 상태면 6초마다 서버 진행작업 확인 → 다른 기기에서 시작하면 여기서도 실시간으로 뜬다.
setInterval(syncCurrentJob, 6000);

// 설정/저장 변경을 로그에 바로 찍는다(테리 요구: 저장이 적용됐는지 하나하나 로그로 확인). 제작 전이라도
// 진행 블록을 열어 로그를 보여준다 — '저장됨' 상태 텍스트와 교차 확인용.
function genLog(text, cls) { $('progress-block')?.classList.remove('hidden'); addLog(text, cls); }
function addLog(text, cls) {
  const line = document.createElement('div');
  if (cls) line.className = cls;
  // 모든 로그 줄에 실시간 시각[HH:MM:SS] 표시(테리 요구). 서버 로그도 이 함수로 들어오므로 전부 시각 찍힘.
  const now = new Date();
  const ts = `[${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}] `;
  line.textContent = ts + text;
  $('log').appendChild(line);
  $('log').scrollTop = $('log').scrollHeight;
}
function showResult(file, title, projectId, scroll = true) {
  $('result-block').classList.remove('hidden');
  $('result-title').textContent = title || '';
  const src = '/api/video/' + file;
  const v = $('result-video');
  v.src = src;
  // ★재생 전 미리보기가 빈 화면(카드영상은 첫 프레임=글자 애니 전 배경만)으로 보이는 문제 →
  //   우리 커버 썸네일(글자+그림)을 poster로 깔아 재생 전에도 내용이 보이게.
  if (projectId) { v.setAttribute('poster', '/portfolio-thumb/' + projectId + '.png'); v.setAttribute('preload', 'metadata'); }
  else v.removeAttribute('poster');
  $('download').href = src;
  $('download').setAttribute('download', (title || 'onvideo') + '.mp4');
  cardVidUpId = projectId || null;
  $('cv-actions').classList.toggle('hidden', !cardVidUpId);
  syncFormat();
  // ★로드 시 복원/동기화(syncCurrentJob)로 부를 땐 scroll=false → 탭 진입 때 자동으로 하단 스크롤되는 증상 방지.
  //   진짜 '방금 제작 완료'일 때만 결과로 스크롤한다.
  if (scroll) $('result-block').scrollIntoView({ behavior: 'smooth' });
}

// ── 카드 완료 화면 업로드(영상처럼) — projectId로 유튜브/인스타. 포폴과 같은 엔드포인트 재사용 ──
let cardVidUpId = null, cardUpId = null;
function cardModal(innerHtml, wire) {
  let box = document.getElementById('card-up-modal');
  if (!box) { box = document.createElement('div'); box.id = 'card-up-modal'; document.body.appendChild(box); }
  box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;padding:20px;z-index:60';
  box.innerHTML = `<div style="background:var(--card);border:1px solid var(--line);border-radius:18px;padding:24px;max-width:520px;width:100%;max-height:90vh;overflow-y:auto">${innerHtml}</div>`;
  const close = () => box.remove();
  box.onclick = (e) => { if (e.target === box || e.target.closest('[data-x="close"]')) close(); };
  wire(box, close);
  return box;
}
const esc2 = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 유튜브 업로드 후 썸네일 지정 결과 안내(쇼츠 첫화면 지연 원인을 바로 알 수 있게).
const ytThumbNote = t => !t ? '' : t.set
  ? '<br><span class="hint">🖼 썸네일 지정됨 — 쇼츠는 유튜브 처리가 끝나야 첫화면(미리보기)에 반영돼요(몇 분~수십 분). 처리 전엔 비어 보일 수 있어요.</span>'
  : `<br><span class="hint" style="color:#d9822b">⚠️ 썸네일 미적용: ${esc2(t.detail || ('HTTP ' + (t.status || '?')))} — 유튜브가 자동 프레임을 쓰므로 첫화면이 더 늦게 떠요.</span>`;
async function cardYouTube(btn) {
  const id = cardVidUpId; if (!id) return;
  const orig = btn.textContent; btn.disabled = true; btn.textContent = '📺 준비 중…';
  try {
    const st = await (await fetch('/api/youtube/status')).json();
    if (!st.connected) { alert('먼저 ⚙ 키 설정에서 유튜브 계정을 연결하세요.'); return; }
    btn.textContent = '📺 제목·설명 만드는 중…';
    const r = await fetch('/api/youtube/meta/' + encodeURIComponent(id)); const meta = await r.json();
    if (!r.ok) throw new Error(meta.error || '메타 생성 실패');
    cardModal(`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2>📺 유튜브 올리기</h2><button class="ghost-btn" data-x="close">✕</button></div>
      <label class="field-label">제목<input id="cu-t" class="input" maxlength="100" value="${esc2(meta.title || '')}"></label>
      <label class="field-label">설명<textarea id="cu-d" class="input" rows="5" maxlength="4900">${esc2(meta.description || '')}</textarea></label>
      <label class="field-label">태그<input id="cu-tags" class="input" value="${esc2((meta.tags || []).join(', '))}"></label>
      <label class="field-label">공개<select id="cu-p" class="input"><option value="public">바로 공개</option><option value="unlisted">미등록</option><option value="private">비공개</option></select></label>
      <button class="primary-btn" data-up="1">유튜브에 올리기</button><p id="cu-msg" class="mini-state"></p>`,
      (box) => { box.querySelector('[data-up]').onclick = async (ev) => {
        const up = ev.target; up.disabled = true; up.textContent = '올리는 중…';
        try {
          const rr = await fetch('/api/youtube/upload/' + encodeURIComponent(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: box.querySelector('#cu-t').value, description: box.querySelector('#cu-d').value, tags: box.querySelector('#cu-tags').value.split(',').map(s => s.trim()).filter(Boolean), privacy: box.querySelector('#cu-p').value }) });
          const d = await rr.json(); if (!rr.ok) throw new Error(d.error || '업로드 실패');
          box.querySelector('#cu-msg').innerHTML = `✅ 완료! <a href="${d.url}" target="_blank" style="color:var(--teal)">${d.url}</a>` + ytThumbNote(d.thumbnail); up.textContent = '완료 🎉';
        } catch (e) { box.querySelector('#cu-msg').textContent = '실패: ' + e.message; up.disabled = false; up.textContent = '유튜브에 올리기'; }
      }; });
  } catch (e) { alert(e.message); } finally { btn.disabled = false; btn.textContent = orig; }
}
async function cardInstagram(btn, id, carousel) {
  if (!id) return;
  const orig = btn.textContent; btn.disabled = true; btn.textContent = '📷 준비 중…';
  try {
    const st = await (await fetch('/api/instagram/status')).json();
    if (!st.connected) { alert('먼저 ⚙ 키 설정에서 인스타 계정을 연결하세요.'); return; }
    btn.textContent = '📷 캡션 만드는 중…';
    const r = await fetch('/api/instagram/caption/' + encodeURIComponent(id)); const d = await r.json();
    if (!r.ok) throw new Error(d.error || '캡션 생성 실패');
    cardModal(`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2>📷 인스타 ${carousel ? '캐러셀 올리기' : '올리기'}</h2><button class="ghost-btn" data-x="close">✕</button></div>
      ${carousel ? '<p class="sub small">🎴 손가락으로 넘기는 게시물(캐러셀)로 올라갑니다.</p>' : `<label class="field-label">방식<select id="cu-k" class="input"><option value="reels">릴스(세로 쇼츠)</option><option value="feed">피드 영상</option></select></label>`}
      <label class="field-label">캡션·해시태그<textarea id="cu-c" class="input" rows="7" maxlength="2200">${esc2(d.caption || '')}</textarea></label>
      <button class="primary-btn" data-up="1">인스타에 올리기</button><p id="cu-msg" class="mini-state">${carousel ? '이미지 변환·업로드에 잠시 걸려요.' : '릴스는 1~2분 걸릴 수 있어요.'}</p>`,
      (box) => { box.querySelector('[data-up]').onclick = async (ev) => {
        const up = ev.target; up.disabled = true; up.textContent = '올리는 중…'; box.querySelector('#cu-msg').textContent = '처리 중…';
        try {
          const rr = carousel
            ? await fetch('/api/instagram/upload-carousel/' + encodeURIComponent(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caption: box.querySelector('#cu-c').value }) })
            : await fetch('/api/instagram/upload/' + encodeURIComponent(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: box.querySelector('#cu-k').value, caption: box.querySelector('#cu-c').value }) });
          const dd = await rr.json(); if (!rr.ok) throw new Error(dd.error || '업로드 실패');
          box.querySelector('#cu-msg').innerHTML = dd.permalink ? `✅ 완료! <a href="${dd.permalink}" target="_blank" style="color:var(--teal)">인스타에서 열기</a>` : '✅ 게시 완료!'; up.textContent = '완료 🎉';
        } catch (e) { box.querySelector('#cu-msg').textContent = '실패: ' + e.message; up.disabled = false; up.textContent = '인스타에 올리기'; }
      }; });
  } catch (e) { alert(e.message); } finally { btn.disabled = false; btn.textContent = orig; }
}
// 👍 페이스북 올리기(완성 영상)
async function cardFacebook(btn, id) {
  if (!id) return;
  const orig = btn.textContent; btn.disabled = true; btn.textContent = '👍 준비 중…';
  try {
    const st = await (await fetch('/api/facebook/status')).json();
    if (!st.connected) { alert('먼저 ⚙ 키 설정에서 페이스북 페이지를 연결하세요.'); return; }
    btn.textContent = '👍 글 만드는 중…';
    const r = await fetch('/api/instagram/caption/' + encodeURIComponent(id) + '?platform=facebook'); const d = await r.json();
    if (!r.ok) throw new Error(d.error || '글 생성 실패');
    cardModal(`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2>👍 페이스북 올리기</h2><button class="ghost-btn" data-x="close">✕</button></div>
      <label class="field-label">글 내용<textarea id="cu-c" class="input" rows="8" maxlength="5000">${esc2(d.caption || '')}</textarea></label>
      <button class="primary-btn" data-up="1">페이스북에 올리기</button><p id="cu-msg" class="mini-state">영상 처리 때문에 1~2분 걸릴 수 있어요.</p>`,
      (box) => { box.querySelector('[data-up]').onclick = async (ev) => {
        const up = ev.target; up.disabled = true; up.textContent = '올리는 중…'; box.querySelector('#cu-msg').textContent = '처리 중…';
        try {
          const rr = await fetch('/api/facebook/upload/' + encodeURIComponent(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caption: box.querySelector('#cu-c').value }) });
          const dd = await rr.json(); if (!rr.ok) throw new Error(dd.error || '업로드 실패');
          box.querySelector('#cu-msg').innerHTML = dd.permalink ? `✅ 완료! <a href="${dd.permalink}" target="_blank" style="color:var(--teal)">페이스북에서 열기</a>` : '✅ 게시 완료!'; up.textContent = '완료 🎉';
        } catch (e) { box.querySelector('#cu-msg').textContent = '실패: ' + e.message; up.disabled = false; up.textContent = '페이스북에 올리기'; }
      }; });
  } catch (e) { alert(e.message); } finally { btn.disabled = false; btn.textContent = orig; }
}
// 🧵 스레드 올리기(완성 영상)
async function cardThreads(btn, id) {
  if (!id) return;
  const orig = btn.textContent; btn.disabled = true; btn.textContent = '🧵 준비 중…';
  try {
    const st = await (await fetch('/api/threads/status')).json();
    if (!st.connected) { alert('먼저 ⚙ 키 설정에서 스레드 계정을 연결하세요.'); return; }
    btn.textContent = '🧵 글 만드는 중…';
    const r = await fetch('/api/instagram/caption/' + encodeURIComponent(id) + '?platform=threads'); const d = await r.json();
    if (!r.ok) throw new Error(d.error || '글 생성 실패');
    cardModal(`<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><h2>🧵 스레드 올리기</h2><button class="ghost-btn" data-x="close">✕</button></div>
      <p class="sub small">글은 500자까지. 링크를 넣으면 글 아래 미리보기로 붙어요.</p>
      <label class="field-label">글 내용<textarea id="cu-c" class="input" rows="7" maxlength="500">${esc2((d.caption || '').slice(0, 500))}</textarea></label>
      <label class="field-label">첨부 링크(선택)<input id="cu-link" class="input" placeholder="예: https://..." /></label>
      <button class="primary-btn" data-up="1">스레드에 올리기</button><p id="cu-msg" class="mini-state">영상 처리 때문에 30초~1분 걸릴 수 있어요.</p>`,
      (box) => { box.querySelector('[data-up]').onclick = async (ev) => {
        const up = ev.target; up.disabled = true; up.textContent = '올리는 중…'; box.querySelector('#cu-msg').textContent = '처리 중…';
        try {
          const rr = await fetch('/api/threads/upload/' + encodeURIComponent(id), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caption: box.querySelector('#cu-c').value, link: box.querySelector('#cu-link').value.trim() }) });
          const dd = await rr.json(); if (!rr.ok) throw new Error(dd.error || '업로드 실패');
          box.querySelector('#cu-msg').innerHTML = dd.permalink ? `✅ 완료! <a href="${dd.permalink}" target="_blank" style="color:var(--teal)">스레드에서 열기</a>` : '✅ 게시 완료!'; up.textContent = '완료 🎉';
        } catch (e) { box.querySelector('#cu-msg').textContent = '실패: ' + e.message; up.disabled = false; up.textContent = '스레드에 올리기'; }
      }; });
  } catch (e) { alert(e.message); } finally { btn.disabled = false; btn.textContent = orig; }
}
$('cv-yt')?.addEventListener('click', (e) => cardYouTube(e.currentTarget));
$('cv-ig')?.addEventListener('click', (e) => cardInstagram(e.currentTarget, cardVidUpId, false));
$('cv-fb')?.addEventListener('click', (e) => cardFacebook(e.currentTarget, cardVidUpId));
$('cv-th')?.addEventListener('click', (e) => cardThreads(e.currentTarget, cardVidUpId));
$('cp-ig')?.addEventListener('click', (e) => cardInstagram(e.currentTarget, cardUpId, true));

// ── 화면비 UI 동기화: 쇼츠(<90초)=세로 9:16 / 롱폼(≥90초)=가로 16:9 ──
//   미리보기 프레임·배지·결과영상의 비율을 길이 선택에 맞춰 바꾼다(.land 클래스=가로).
function syncFormat() {
  const dur = Number($('duration')?.value || 30);
  const land = dur >= 90;
  const badge = $('ph-badge'); if (badge) badge.textContent = 'MP4 · ' + (land ? '16:9' : '9:16');
  const frame = $('ph-frame'); if (frame) frame.classList.toggle('land', land);
  const rv = $('result-video'); if (rv) rv.classList.toggle('land', land);
}
$('duration')?.addEventListener('change', syncFormat);
$('duration')?.addEventListener('input', syncFormat);
syncFormat();


// 영상 종류 = 버튼(세그먼트)으로 고른다. 네이티브 select가 일부 브라우저에서 안 열려서 버튼으로 교체.
// aiClips 는 숨은 input(값: 0=사진영상, 1~3=영화 장면 수). '영화'을 골랐을 때만 장면수·자동끄기 노출.
let lastMotionClips = 1; // 사진영상↔영화 오갈 때 마지막으로 고른 장면 수 기억
function setAiClips(n) {
  n = Math.max(0, Math.min(20, Number(n) || 0)); // 1~20 임의 허용(장면수 넘으면 서버가 자동 조정)
  if (n > 0) lastMotionClips = n;
  const hid = $('aiClips'); if (hid) hid.value = String(n);
  $('vtype-photo')?.classList.toggle('active', n === 0);
  $('vtype-motion')?.classList.toggle('active', n > 0);
  $('motion-count-row')?.classList.toggle('hidden', n === 0);
  // 프리셋 버튼 중 일치하는 것만 active(임의값이면 전부 비활성 → 커스텀 입력이 현재값).
  document.querySelectorAll('.vclip-n').forEach((b) => b.classList.toggle('active', Number(b.dataset.clips) === n));
  const ci = $('vclip-custom'); if (ci && n > 0 && !document.querySelector('.vclip-n.active')) ci.value = String(n);
}
// 영화 장면 수 '직접 입력' 저장 — 확실히 적용(값 읽기→setAiClips→폼저장) + '저장됨' 표시 + 로그.
function saveVclipCustom() {
  const raw = Number($('vclip-custom')?.value);
  if (!Number.isFinite(raw) || raw < 1) { const s = $('vclip-saved'); if (s) { s.style.color = '#e0410a'; s.textContent = '1~20 사이 숫자를 넣어주세요.'; } return; }
  const n = Math.max(1, Math.min(20, Math.round(raw)));
  setAiClips(n); saveFormState();
  const s = $('vclip-saved'); if (s) { s.style.color = '#2bb673'; s.textContent = `✅ 저장됨 — 영화 장면 ${n}개로 만들어요.`; }
  genLog(`🎬 영화 장면 수 = ${n}개로 저장됨`);
}
// 장면(이미지) 수 직접 지정 — 세그먼트 버튼. 0=자동(길이로).
function setSceneCount(n) {
  n = Number(n) || 0;
  const hid = $('scene-count'); if (hid) hid.value = String(n);
  document.querySelectorAll('.sc-n').forEach((b) => b.classList.toggle('active', Number(b.dataset.n) === n));
}
document.querySelectorAll('.sc-n').forEach((b) => b.addEventListener('click', () => { setSceneCount(Number(b.dataset.n)); saveFormState(); $('duration')?.dispatchEvent(new Event('input')); }));

// 제목 폰트 선택 — 미리보기 칩. 고른 값은 hidden #font 에 저장되어 /api/generate 로 전달된다.
function setFont(f) {
  const v = f || ''; // 빈값 = '자동'(디자인별 기본 폰트)
  const hid = $('font'); if (hid) hid.value = v;
  document.querySelectorAll('.font-chip').forEach((b) => b.classList.toggle('active', (b.dataset.font || '') === v));
}
document.querySelectorAll('.font-chip').forEach((b) => b.addEventListener('click', () => { setFont(b.dataset.font); saveFormState(); }));

$('vtype-photo')?.addEventListener('click', () => { setAiClips(0); saveFormState(); genLog('📷 사진 영상으로 설정됨'); $('duration')?.dispatchEvent(new Event('input')); });
$('vtype-motion')?.addEventListener('click', () => { setAiClips(lastMotionClips); saveFormState(); genLog(`🎬 영화으로 설정됨 (장면 ${lastMotionClips}개)`); $('duration')?.dispatchEvent(new Event('input')); });
// 영화 장면 수 프리셋 버튼 — 누르면 즉시 적용 + 로그.
document.querySelectorAll('.vclip-n').forEach((b) => b.addEventListener('click', () => { const n = Number(b.dataset.clips) || 1; setAiClips(n); saveFormState(); if ($('vclip-saved')) $('vclip-saved').textContent = ''; genLog(`🎬 영화 장면 수 = ${n}개`); }));
// 직접 입력 저장 — 버튼 + Enter 둘 다(키 안 먹던 문제 방지).
$('vclip-save')?.addEventListener('click', saveVclipCustom);
$('vclip-custom')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveVclipCustom(); } });
document.querySelectorAll('.vclip-n').forEach((b) => b.addEventListener('click', () => { setAiClips(Number(b.dataset.clips)); saveFormState(); $('duration')?.dispatchEvent(new Event('input')); }));
setAiClips(0);

// ── 키 설정 모달 ──
const KEY_META = [
  { k: 'GEMINI_KEYS', label: 'Google Gemini (대본·이미지)', desc: '여러 개는 콤마로. 하나 소진되면 자동으로 다음 키 사용.', link: 'https://aistudio.google.com/apikey' },
  { k: 'REPLICATE_API_TOKEN', label: 'Replicate (영화 + 이미지 · 핵심)', desc: '영화(Seedance)와 이미지(Flux)를 둘 다 만들어요. fal/RunPod 충전 크레딧이 소진되면 자동으로 여기로 전환돼요(종량제).', link: 'https://replicate.com/account/api-tokens' },
  { k: 'ELEVENLABS_API_KEY', label: 'ElevenLabs (음성·배경음악)', desc: '나레이션과 BGM 생성.', link: 'https://elevenlabs.io/app/settings/api-keys' },
  { k: 'OPENAI_API_KEY', label: 'OpenAI (폴백 대본)', desc: 'Gemini 실패 시 대본 폴백.', link: 'https://platform.openai.com/api-keys' },
  { k: 'FAL_KEY', label: 'fal.ai (이미지 생성 — 충전액 먼저)', desc: '이미지 생성에 먼저 쓰여요(충전해둔 fal 크레딧 소진까지). 소진되면 Replicate로 자동 전환돼요. 영화(움직임)는 Replicate/RunPod가 맡아요.', link: 'https://fal.ai/dashboard/keys', topup: 'https://fal.ai/dashboard/billing', balance: true },
  { k: 'FAL_ADMIN_KEY', label: 'fal.ai Admin 키 (잔액 조회용·선택)', desc: '아래 「잔액확인」이 "권한 없음"이면, fal에서 Admin 권한 키를 하나 더 만들어 여기에 넣으세요.', link: 'https://fal.ai/dashboard/keys' },
  { k: 'RUNPOD_API_KEY', label: 'RunPod (영화 — 풍경 컷 GPU)', desc: 'Wan2.2 영상 클립용 클라우드 GPU. 풍경 장면에 크레딧 소진까지 쓰여요(소진되면 Replicate로 자동 전환). 인물 장면은 Replicate Seedance.', link: 'https://www.runpod.io/console/user/settings', topup: 'https://www.runpod.io/console/user/billing' },
  { k: 'YOUTUBE_API_KEY', label: 'YouTube API 키 (하이라이트 검색 — 강력 권장)', desc: '하이라이트 소재 검색에 써요. 이걸 넣으면 유튜브 계정 연결(로그인)이 만료·해지돼도 검색이 안 죽어요. Google Cloud Console에서 "YouTube Data API v3"를 켜고 "API 키"를 만들면 됩니다(무료).', link: 'https://console.cloud.google.com/apis/credentials' },
];

// 키 설정 비밀번호는 서버에서 검증하고 현재 탭에서 한 번만 묻는다.
async function keyGatePass() {
  const key = 'keys-unlocked-v2';
  if (sessionStorage.getItem(key) === '1') return true;
  const pin = prompt('키 설정 비밀번호를 입력하세요');
  if (pin === null) return false;
  try {
    const result = await fetch('/api/settings/unlock', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({pin}),
    });
    if (!result.ok) {
      const data = await result.json().catch(() => ({}));
      alert(data.error || '키 설정 비밀번호를 확인하지 못했어요.');
      return false;
    }
    sessionStorage.setItem(key, '1');
    return true;
  } catch {
    alert('키 설정에 연결하지 못했어요. 다시 시도해 주세요.');
    return false;
  }
}

$('settings-btn').onclick = async () => {
  const button = $('settings-btn');
  button.disabled = true;
  let unlocked;
  try { unlocked = await keyGatePass(); } finally { button.disabled = false; }
  if (!unlocked) return;
  // ★입력칸을 먼저 렌더 + 모달 먼저 표시 — reveal fetch가 실패(401 등)해도 입력칸은 무조건 뜨게.
  $('key-fields').innerHTML = KEY_META.map((m) => `
    <div class="key-field">
      <label>${m.label}</label>
      <div class="desc">${m.desc} <a href="${m.link}" target="_blank">키 발급 →</a>${m.topup ? ` · <a href="${m.topup}" target="_blank">💳 충전하기 →</a>` : ''}</div>
      <div class="saved-state" data-state="${m.k}"><div class="desc">…</div></div>
      <input class="input" data-key="${m.k}" placeholder="새 키 입력(비우면 유지)" style="margin-top:6px" />
      ${m.balance ? '<div style="margin-top:6px"><button type="button" class="ghost-btn small" id="fal-bal-btn">💰 잔액확인</button> <span id="fal-bal" class="desc"></span></div>' : ''}
    </div>`).join('');
  const fbBtn = $('fal-bal-btn'); if (fbBtn) fbBtn.onclick = checkFalBalance;
  $('settings-msg').textContent = '';
  if ($('yt-msg')) $('yt-msg').textContent = '';
  $('settings-modal').classList.remove('hidden');
  refreshYtStatus();
  refreshIgStatus();
  refreshFbStatus();
  refreshThStatus();
  refreshRunpod();
  // 저장된 키 상태는 뒤에서 채운다(실패해도 입력엔 영향 없음).
  try {
    const reveal = await (await fetch('/api/settings/reveal')).json();
    KEY_META.forEach((m) => {
      const el = document.querySelector(`[data-state="${m.k}"]`);
      if (el) el.innerHTML = reveal && reveal[m.k]
        ? `<div class="saved">● 저장됨: ${reveal[m.k]}</div>`
        : '<div class="desc">미설정</div>';
    });
  } catch {
    document.querySelectorAll('.saved-state').forEach((el) => { el.innerHTML = '<div class="desc">미설정</div>'; });
    $('settings-msg').textContent = '저장된 키 상태는 못 불러왔지만 입력·저장은 됩니다.';
  }
};
$('settings-close').onclick = () => $('settings-modal').classList.add('hidden');

// ── yt-dlp 즉시 최신화(하이라이트 봇차단 풀기, 폰/태블릿에서도) ──
async function refreshYtVer() {
  try { const d = await (await fetch('/api/youtube/update-ytdlp')).json();
    if ($('yt-ver')) $('yt-ver').textContent = d.version ? `(현재 ${d.version})` : '';
  } catch {}
}
$('yt-update')?.addEventListener('click', async () => {
  const btn = $('yt-update'); btn.disabled = true; btn.textContent = '최신화 중… (20~40초)';
  if ($('yt-update-msg')) $('yt-update-msg').textContent = '';
  try {
    const r = await fetch('/api/youtube/update-ytdlp', {method:'POST'});
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '최신화 실패');
    $('yt-update-msg').innerHTML = d.changed
      ? `✅ 최신화 완료! ${d.before} → <b>${d.after}</b>. 이제 다시 제작해 보세요.`
      : `✅ 이미 최신이에요 (${d.after}). 이것도 막히면 쿠키를 새로 등록해 주세요.`;
    refreshYtVer();
  } catch (e) { $('yt-update-msg').textContent = '실패: ' + e.message + ' (잠시 후 다시 시도)'; }
  finally { btn.disabled = false; btn.textContent = '🔄 지금 최신화'; }
});
refreshYtVer();

// Seedance(fal) 잔액확인 — admin 키가 있으면 그걸로, 없으면 일반 키로 시도(권한 없으면 안내).
async function checkFalBalance() {
  const span = $('fal-bal'); if (!span) return;
  span.textContent = '조회 중…';
  try {
    const d = await (await fetch('/api/fal/balance')).json();
    if (!d.configured) { span.textContent = 'fal 키 미설정'; return; }
    if (!d.ok) { span.innerHTML = `⚠️ 조회 실패(${d.error || ''}) — Admin 키를 넣으면 돼요(위 Admin 키 칸).`; return; }
    span.innerHTML = (typeof d.credits === 'number')
      ? `<b style="color:var(--teal)">잔액 $${d.credits.toFixed(2)}</b>${d.usedAdmin ? '' : ' (일반 키로 조회됨)'}`
      : '잔액 숫자를 못 읽었어요 — fal 대시보드에서 확인하세요.';
  } catch { span.textContent = '조회 실패'; }
}

// ── RunPod(영화 GPU) 현황: 잔액 + 실행 중 팟 + 지금 끄기 ──
// 상단 배지(gpu-badge)는 항상, 설정 모달 안 정보(runpod-info/status)는 열렸을 때 함께 갱신한다.
function setGpuBadge(state, label) {
  const b = $('gpu-badge'); if (!b) return;
  b.className = 'gpu-badge ' + state; // off=초록(과금없음) / on=빨강(과금중) / unknown=회색
  b.textContent = '● ' + label;
}
async function refreshRunpod() {
  const info = $('runpod-info'), st = $('runpod-status');
  if (info) { info.textContent = '상태 확인 중…'; if (st) st.textContent = ''; }
  try {
    const d = await (await fetch('/api/runpod/status')).json();
    if (!d.configured) {
      setGpuBadge('unknown', 'GPU 미설정');
      if (info) info.textContent = 'RunPod 키 미설정 — 위에서 키를 저장하면 잔액·상태가 표시됩니다.';
      return;
    }
    const bal = (typeof d.balance === 'number') ? ('잔액 $' + d.balance.toFixed(2)) : '잔액 조회 불가';
    const running = (d.pods || []).filter(p => p.status === 'RUNNING');
    // ★상단 배지: 꺼짐이면 초록 "GPU 꺼짐", 켜졌으면 빨강 깜빡 "GPU 켜짐(과금중)"
    if (running.length) setGpuBadge('on', `GPU 켜짐 ${running.length}대 · 과금중`);
    else setGpuBadge('off', 'GPU 꺼짐 · 과금없음');
    if (st) st.innerHTML = running.length
      ? `<span style="color:#e0a030">● GPU ${running.length}대 켜짐(과금 중)</span>`
      : '<span style="color:var(--teal)">● 꺼짐</span>';
    if (info) info.textContent = `${bal} · ${running.length ? ('켜진 GPU ' + running.length + '대 — 아래 「지금 GPU 끄기」로 중단') : 'GPU 꺼짐(과금 없음)'}`;
  } catch {
    setGpuBadge('unknown', 'GPU 확인실패');
    if (info) info.textContent = '상태를 불러오지 못했습니다.';
  }
}
// 상단 배지 클릭 = 설정 열어 GPU 섹션 보이기(끄기 버튼까지). 설정 버튼을 그대로 눌러 모달 열고 스크롤.
$('gpu-badge')?.addEventListener('click', () => {
  $('settings-btn')?.click();
  setTimeout(() => $('runpod-section')?.scrollIntoView({behavior:'smooth', block:'center'}), 150);
});
// 페이지 로드시 1회 + 1분마다 자동 갱신(제작 중이면 pollGpuFast가 더 자주 갱신).
refreshRunpod();
setInterval(refreshRunpod, 60000);
$('runpod-refresh')?.addEventListener('click', refreshRunpod);
$('runpod-stop')?.addEventListener('click', async () => {
  const msg = $('runpod-msg');
  if (!confirm('실행 중인 영화 GPU를 모두 끌까요? (진행 중인 영상 작업이 있으면 실패할 수 있어요)')) return;
  if (msg) msg.textContent = '끄는 중…';
  try {
    const d = await (await fetch('/api/runpod/stop', {method:'POST'})).json();
    if (msg) msg.textContent = d.stopped && d.stopped.length ? `GPU ${d.stopped.length}대 껐습니다(과금 중단).` : '켜진 GPU가 없습니다.';
    refreshRunpod();
  } catch { if (msg) msg.textContent = '끄기 실패 — 잠시 후 다시 시도하세요.'; }
});

// ── 유튜브 연결 ──
async function refreshYtStatus() {
  try {
    const s = await (await fetch('/api/youtube/status')).json();
    const st = $('yt-status');
    const accts = s.accounts || [];
    if (s.connected) st.innerHTML = `<span style="color:var(--teal)">● ${accts.length}개 채널 연결됨</span>`;
    else if (s.hasClient) st.innerHTML = '<span style="color:#e0a030">ID/Secret 저장됨 — 채널 추가 필요</span>';
    else st.textContent = '미연결';
    renderAcctList('yt-accounts', 'youtube', accts);
    $('yt-connect').disabled = !s.hasClient;
  } catch {}
}
$('yt-save-config')?.addEventListener('click', async () => {
  const clientId = $('yt-client-id').value.trim();
  const clientSecret = $('yt-client-secret').value.trim();
  if (!clientId && !clientSecret) { $('yt-msg').textContent = 'ID/Secret을 입력하세요.'; return; }
  await fetch('/api/youtube/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, clientSecret }) });
  $('yt-msg').textContent = '저장했습니다. 이제 "유튜브 계정 연결"을 누르세요.';
  $('yt-client-id').value = ''; $('yt-client-secret').value = '';
  refreshYtStatus();
});
$('yt-connect')?.addEventListener('click', async () => {
  $('yt-msg').textContent = '구글 동의 창을 여는 중…';
  try {
    const d = await (await fetch('/api/youtube/auth')).json();
    if (!d.url) throw new Error(d.error || '연결 URL 실패');
    window.open(d.url, '_blank');
    $('yt-msg').textContent = '새 창에서 구글 로그인·허용 후, 이 창으로 돌아와 상태를 새로고침하세요.';
    setTimeout(refreshYtStatus, 4000);
  } catch (e) { $('yt-msg').textContent = e.message; }
});
// ── 인스타 연결 ──
// 멀티계정 목록 렌더(유튜브/인스타/페북 공용) — 이름(라벨)·✎이름변경·✕삭제
function renderAcctList(boxId, platform, accts) {
  const box = $(boxId); if (!box) return;
  box.innerHTML = (accts || []).map(a => {
    const name = a.label || a.username || a.pageName || a.channelTitle || '(이름없음)';
    const sub = (platform === 'instagram' || platform === 'threads') ? ('@' + (a.username || a.igUserId || a.userId || '')) : platform === 'youtube' ? (a.channelTitle || '') : (a.pageName || a.pageId || '');
    return `<div class="acct-row"><div class="acct-grow"><div class="acct-name">${esc2(name)}</div>${sub ? `<div class="acct-sub">${esc2(sub)}</div>` : ''}</div>
      <button class="acct-ren" data-acct-ren="${esc2(a.id)}" data-platform="${platform}" title="이름 변경">✎</button>
      <button class="acct-del" data-acct-del="${esc2(a.id)}" data-platform="${platform}" title="삭제">✕</button></div>`;
  }).join('');
}
function refreshAcctPlatform(platform) {
  if (platform === 'instagram') refreshIgStatus();
  else if (platform === 'facebook') refreshFbStatus();
  else if (platform === 'threads') refreshThStatus();
  else refreshYtStatus();
}
async function refreshIgStatus() {
  const st = $('ig-status'); if (!st) return;
  try {
    const s = await (await fetch('/api/instagram/status')).json();
    const accts = s.accounts || [];
    if (s.connected) st.innerHTML = `<span style="color:var(--teal)">● ${accts.length}개 연결됨</span>`;
    else st.textContent = '미연결';
    renderAcctList('ig-accounts', 'instagram', accts);
    if (s.connected) refreshIgActivity();
  } catch {}
}
// 계정 이름변경(✎)·삭제(✕) 위임 — 유튜브/인스타/페북 공용
document.addEventListener('click', async (e) => {
  const rb = e.target.closest('[data-acct-ren]');
  if (rb) {
    const platform = rb.dataset.platform, id = rb.dataset.acctRen;
    const nn = prompt('계정 이름(표시용)을 입력하세요'); if (nn == null || !nn.trim()) return;
    try {
      await fetch('/api/' + platform + '/accounts/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label: nn.trim() }) });
      refreshAcctPlatform(platform);
    } catch {}
    return;
  }
  const b = e.target.closest('[data-acct-del]'); if (!b) return;
  const platform = b.dataset.platform, id = b.dataset.acctDel;
  if (!confirm('이 계정을 목록에서 삭제할까요? (올린 게시물은 그대로 남아요)')) return;
  try {
    await fetch('/api/' + platform + '/accounts/' + encodeURIComponent(id), { method: 'DELETE' });
    refreshAcctPlatform(platform);
  } catch {}
});
// 인스타 업로드 페이스 — 오늘 몇 개·마지막 게시 시각(실제 인스타 기준).
async function refreshIgActivity() {
  const el = $('ig-activity'); if (!el) return;
  try {
    const a = await (await fetch('/api/instagram/activity')).json();
    if (a.error) { el.innerHTML = `<span style="color:var(--muted)">📅 업로드 현황 확인 불가 — ${a.error}</span>`; return; }
    let last = '없음';
    if (a.lastAt) {
      const d = new Date(a.lastAt);
      const hhmm = d.toLocaleTimeString('ko-KR', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit'});
      const mins = Math.floor((Date.now() - d.getTime()) / 60000);
      const ago = mins < 1 ? '방금' : mins < 60 ? `${mins}분 전` : mins < 1440 ? `${Math.floor(mins / 60)}시간 전` : `${Math.floor(mins / 1440)}일 전`;
      last = `${hhmm} (${ago})`;
    }
    el.innerHTML = `<span style="color:var(--teal)">📅 오늘 <b>${a.today}</b>개 올림 · 마지막 게시 ${last} · 총 ${a.total}개</span>`;
  } catch {}
}
$('ig-connect')?.addEventListener('click', async () => {
  const igUserId = $('ig-user-id').value.trim();
  const accessToken = $('ig-token').value.trim();
  const base = $('ig-base').value;
  const label = $('ig-label') ? $('ig-label').value.trim() : '';
  if (!igUserId || !accessToken) { $('ig-msg').textContent = '계정 ID와 토큰을 입력하세요.'; return; }
  $('ig-msg').textContent = '연결 확인 중…';
  try {
    const r = await fetch('/api/instagram/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ igUserId, accessToken, base, label }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '연결 실패');
    $('ig-msg').innerHTML = `<span style="color:var(--teal)">✅ 추가됐습니다 · @${d.username}</span>`;
    $('ig-token').value = ''; $('ig-user-id').value = ''; if ($('ig-label')) $('ig-label').value = '';
    refreshIgStatus();
  } catch (e) { $('ig-msg').textContent = '실패: ' + e.message; }
});
// ── 페이스북 연결 ──
async function refreshFbStatus() {
  const st = $('fb-status'); if (!st) return;
  try {
    const s = await (await fetch('/api/facebook/status')).json();
    const accts = s.accounts || [];
    if (s.connected) { st.innerHTML = `<span style="color:var(--teal)">● ${accts.length}개 연결됨</span>`; refreshFbActivity(); }
    else st.textContent = '미연결';
    renderAcctList('fb-accounts', 'facebook', accts);
  } catch {}
}
async function refreshFbActivity() {
  const el = $('fb-activity'); if (!el) return;
  try {
    const a = await (await fetch('/api/facebook/activity')).json();
    if (a.error) { el.innerHTML = `<span style="color:var(--muted)">📅 업로드 현황 확인 불가 — ${a.error}</span>`; return; }
    let last = '없음';
    if (a.lastAt) {
      const d = new Date(a.lastAt);
      const hhmm = d.toLocaleTimeString('ko-KR', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit'});
      const mins = Math.floor((Date.now() - d.getTime()) / 60000);
      const ago = mins < 1 ? '방금' : mins < 60 ? `${mins}분 전` : mins < 1440 ? `${Math.floor(mins / 60)}시간 전` : `${Math.floor(mins / 1440)}일 전`;
      last = `${hhmm} (${ago})`;
    }
    el.innerHTML = `<span style="color:var(--teal)">📅 오늘 <b>${a.today}</b>개 올림 · 마지막 게시 ${last} · 총 ${a.total}개</span>`;
  } catch {}
}
$('fb-connect')?.addEventListener('click', async () => {
  const pageId = $('fb-page-id').value.trim();
  const pageAccessToken = $('fb-token').value.trim();
  const label = $('fb-label') ? $('fb-label').value.trim() : '';
  if (!pageId || !pageAccessToken) { $('fb-msg').textContent = '페이지 ID와 토큰을 입력하세요.'; return; }
  $('fb-msg').textContent = '연결 확인 중…';
  try {
    const r = await fetch('/api/facebook/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pageId, pageAccessToken, label }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '연결 실패');
    $('fb-msg').innerHTML = `<span style="color:var(--teal)">✅ 추가됐습니다 · ${d.pageName}</span>`;
    $('fb-token').value = ''; $('fb-page-id').value = ''; if ($('fb-label')) $('fb-label').value = '';
    refreshFbStatus();
  } catch (e) { $('fb-msg').textContent = '실패: ' + e.message; }
});
// ── 스레드(Threads) 연결 — 유튜브처럼 OAuth 버튼(앱 ID/Secret 저장 → 로그인·허용) ──
async function refreshThStatus() {
  const st = $('th-status'); if (!st) return;
  try {
    const s = await (await fetch('/api/threads/status')).json();
    const accts = s.accounts || [];
    if (s.connected) { st.innerHTML = `<span style="color:var(--teal)">● ${accts.length}개 연결됨</span>`; refreshThActivity(); }
    else if (s.hasClient) st.innerHTML = '<span style="color:#e0a030">App ID/Secret 저장됨 — 계정 추가 필요</span>';
    else st.textContent = '미연결';
    renderAcctList('th-accounts', 'threads', accts);
    if ($('th-connect')) $('th-connect').disabled = !s.hasClient;
  } catch {}
}
async function refreshThActivity() {
  const el = $('th-activity'); if (!el) return;
  try {
    const a = await (await fetch('/api/threads/activity')).json();
    if (a.error) { el.innerHTML = `<span style="color:var(--muted)">📅 업로드 현황 확인 불가 — ${a.error}</span>`; return; }
    let last = '없음';
    if (a.lastAt) {
      const d = new Date(a.lastAt);
      const hhmm = d.toLocaleTimeString('ko-KR', {timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit'});
      const mins = Math.floor((Date.now() - d.getTime()) / 60000);
      const ago = mins < 1 ? '방금' : mins < 60 ? `${mins}분 전` : mins < 1440 ? `${Math.floor(mins / 60)}시간 전` : `${Math.floor(mins / 1440)}일 전`;
      last = `${hhmm} (${ago})`;
    }
    el.innerHTML = `<span style="color:var(--teal)">📅 오늘 <b>${a.today}</b>개 올림 · 마지막 게시 ${last} · 총 ${a.total}개</span>`;
  } catch {}
}
$('th-save-config')?.addEventListener('click', async () => {
  const appId = $('th-app-id').value.trim();
  const appSecret = $('th-app-secret').value.trim();
  if (!appId && !appSecret) { $('th-msg').textContent = 'App ID/Secret을 입력하세요.'; return; }
  await fetch('/api/threads/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appId, appSecret }) });
  $('th-msg').textContent = '저장했습니다. 이제 "스레드 로그인으로 계정 추가"를 누르세요.';
  $('th-app-id').value = ''; $('th-app-secret').value = '';
  refreshThStatus();
});
$('th-connect')?.addEventListener('click', async () => {
  $('th-msg').textContent = '스레드 로그인 창을 여는 중…';
  try {
    const d = await (await fetch('/api/threads/auth')).json();
    if (!d.url) throw new Error(d.error || '연결 URL 실패');
    window.open(d.url, '_blank');
    $('th-msg').textContent = '새 창에서 스레드 로그인·허용 후, 이 창으로 돌아와 상태를 새로고침하세요.';
    setTimeout(refreshThStatus, 4000);
  } catch (e) { $('th-msg').textContent = e.message; }
});
$('save-keys').onclick = async () => {
  // 1) 단가를 localStorage에 저장(studio.js가 onvideo-unit-rates에서 읽어씀)
  const rateStore = {};
  ['draft', 'image', 'voice', 'music'].forEach((k) => {
    const el = $('rate-' + k);
    const v = el && el.value.trim();
    rateStore[k] = v === '' || v == null ? null : Number(v);
  });
  try { localStorage.setItem('onvideo-unit-rates', JSON.stringify(rateStore)); } catch {}

  // 2) 새로 입력한 키만 서버에 저장(비운 칸은 기존 유지)
  const body = {};
  document.querySelectorAll('#key-fields input').forEach((i) => {
    if (i.value.trim()) body[i.dataset.key] = i.value.trim();
  });
  if (Object.keys(body).length) {
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  }
  $('settings-msg').textContent = '저장했습니다.';
  setTimeout(() => $('settings-modal').classList.add('hidden'), 800);
};

// ── 비밀번호 변경 ──
if ($('pw-save')) $('pw-save').onclick = async () => {
  const cur = $('pw-current').value, next = $('pw-next').value, conf = $('pw-confirm').value;
  const msg = $('pw-msg');
  if (next.length < 6) { msg.textContent = '새 비밀번호는 6자 이상이어야 합니다.'; return; }
  if (next !== conf) { msg.textContent = '새 비밀번호 확인이 일치하지 않습니다.'; return; }
  msg.textContent = '변경 중…';
  try {
    const r = await fetch('/api/password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current: cur, next }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { msg.textContent = j.error || '변경에 실패했습니다.'; return; }
    msg.textContent = '✅ 비밀번호를 변경했습니다. 다음 로그인부터 새 비밀번호를 쓰세요.';
    $('pw-current').value = $('pw-next').value = $('pw-confirm').value = '';
  } catch (e) { msg.textContent = '변경 실패: ' + (e && e.message || e); }
};

// ── 로그인 ──
// 로그인되지 않았으면 true(로그인 필요), 로그인/불필요면 false 반환.
async function checkAuth() {
  try {
    const a = await (await fetch('/api/auth')).json();
    if (a.required && !a.ok) { $('login-overlay').classList.remove('hidden'); return true; }
  } catch {}
  return false;
}
$('login-btn').onclick = async () => {
  const pw = $('login-pw').value;
  const r = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: pw }),
  });
  if (r.ok) { $('login-overlay').classList.add('hidden'); loadCategories(); }
  else $('login-err').textContent = '비밀번호를 확인하세요.';
};
$('login-pw')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('login-btn').click(); });

// ── 다크/라이트 토글 (기본 라이트) ──
function applyTheme(t) {
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
  const btn = $('theme-btn');
  if (btn) btn.textContent = t === 'dark' ? '☀️' : '🌙';
}
applyTheme(localStorage.getItem('lvm-theme') || 'light');
$('theme-btn')?.addEventListener('click', () => {
  const next = (localStorage.getItem('lvm-theme') || 'light') === 'dark' ? 'light' : 'dark';
  localStorage.setItem('lvm-theme', next);
  applyTheme(next);
});

// ── 버전 배지(재배포 확인용) ──
fetch('/api/version').then(r => r.json()).then(d => { const v = $('ver'); if (v) v.textContent = 'v' + (d.version || '?'); }).catch(() => {});

// ── 예상 비용 표시 토글(키설정 모달 안 체크박스) ──
// 강의 화면엔 비용이 안 보이게 기본 OFF. 관리자가 키설정에서 켜면 표시.
function setDev(on) {
  if (on) document.documentElement.setAttribute('data-dev', 'on');
  else document.documentElement.removeAttribute('data-dev');
  localStorage.setItem('onvideo-dev', on ? '1' : '0');
  const cb = $('cost-visible');
  if (cb) cb.checked = on;
}
setDev(localStorage.getItem('onvideo-dev') === '1');
$('cost-visible')?.addEventListener('change', (e) => setDev(e.target.checked));

// ── 로그 복사 / 크게보기 ──
function flashCopied(btn) {
  const orig = btn.textContent;
  btn.textContent = '✓ 복사됨';
  setTimeout(() => { btn.textContent = orig; }, 1200);
}
async function copyLog(btn) {
  const text = $('log')?.innerText || '';
  try { await navigator.clipboard.writeText(text); flashCopied(btn); }
  catch { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); document.execCommand('copy'); t.remove(); flashCopied(btn); }
}
$('log-copy')?.addEventListener('click', (e) => copyLog(e.currentTarget));
$('log-modal-copy')?.addEventListener('click', (e) => copyLog(e.currentTarget));
// 로그 수동 초기화(테리 요구: 이거 누르기 전엔 로그가 사라지면 안 됨). 진행 중이면 막는다.
$('log-clear')?.addEventListener('click', () => {
  if (curJobId) { alert('제작이 진행 중일 땐 로그를 지울 수 없어요. 끝난 뒤에 초기화하세요.'); return; }
  if (!confirm('로그를 모두 지울까요?')) return;
  if ($('log')) $('log').textContent = '';
  logJobId = null; logCount = 0;
});
let logMirror = null;
$('log-expand')?.addEventListener('click', () => {
  const big = $('log-big'), src = $('log');
  if (big && src) big.innerHTML = src.innerHTML;
  $('log-modal').classList.remove('hidden');
  // 제작 중이면 실시간 미러링(기존 로그 로직은 안 건드림)
  logMirror = setInterval(() => { if (big && src) { big.innerHTML = src.innerHTML; big.scrollTop = big.scrollHeight; } }, 500);
});
function closeLogModal() {
  $('log-modal').classList.add('hidden');
  if (logMirror) { clearInterval(logMirror); logMirror = null; }
}
$('log-modal-close')?.addEventListener('click', closeLogModal);
$('log-modal')?.addEventListener('click', (e) => { if (e.target === $('log-modal')) closeLogModal(); });

// ── 입력 폼 상태 영속(탭 이동·새로고침에도 유지, '초기화' 전까지 삭제 안 됨) ──
// 업로드한 사진 파일은 브라우저 보안상 복원 불가 → 텍스트/선택값만 저장.
const FORM_KEY = 'onvideo-form';
function saveFormState() {
  try {
    const activeTopic = document.querySelector('.topic-item.active');
    const s = {
      mode, selectedPreset,
      url: $('url')?.value || '',
      topicInput: $('topic-input')?.value || '',
      topics: window.__topics || [],
      selectedTopic: activeTopic ? activeTopic.dataset.title : '',
      duration: $('duration')?.value,
      voice: $('voice')?.value || '',
      imageStyle: $('image-style')?.value,
      ethnicity: $('ethnicity')?.value || 'auto',
      characterId: $('character-select')?.value || '',
      quality: $('quality')?.value,
      font: $('font')?.value || '', // 빈값=자동(디자인별 기본 폰트). 기본값 강제하면 '자동'이 안 유지됨.
      sceneCount: $('scene-count')?.value || '0',
      aiClips: $('aiClips')?.value || '0',
      keywords: $('keywords')?.value || '',
      facts: $('facts')?.value || '',

      productLock: $('product-lock')?.checked || false,
      product: ['name', 'price', 'benefit', 'url'].reduce((o, k) => { o[k] = $('product-' + k)?.value || ''; return o; }, {}),
      // 카드뉴스 입력(새로고침에도 유지, '초기화' 전까진 안 지움)
      cardTopic: $('card-topic')?.value || '',
      cardCount: $('card-count')?.value,
      cardBg: $('card-bg')?.value,
      cardOutput,
      cardNarration: $('card-narration')?.checked || false,
      cardBgm: $('card-bgm') ? $('card-bgm').checked : true,
      cardMotion: $('card-motion')?.value,
      cardTheme: $('card-theme')?.value,
    };
    localStorage.setItem(FORM_KEY, JSON.stringify(s));
  } catch {}
}
// setMode는 saveFormState를 호출하므로, 복원/리셋 땐 저장을 안 하는 조용한 버전을 쓴다.
function setModeSilent(m) { applyMode(m); }
function restoreFormState() {
  let s; try { s = JSON.parse(localStorage.getItem(FORM_KEY) || 'null'); } catch {}
  if (!s) return;
  if (s.mode) setModeSilent(s.mode);
  if (s.url != null) $('url').value = s.url;
  if (s.topicInput != null) $('topic-input').value = s.topicInput;
  if (Array.isArray(s.topics) && s.topics.length) renderTopics(s.topics, s.selectedTopic);
  if (s.duration) $('duration').value = s.duration;
  if (s.voice != null && $('voice')) $('voice').value = s.voice;
  if (s.imageStyle && $('image-style')) { $('image-style').value = s.imageStyle; renderStyleGallery(); }
  setEth(s.ethnicity || 'auto');
  syncCharacterRow();
  if (s.characterId != null && $('character-select')) { $('character-select').value = s.characterId; updateCharacterThumb(); }
  if (s.quality && $('quality')) $('quality').value = s.quality;
  if (s.font != null) setFont(s.font);
  if (s.sceneCount != null) setSceneCount(Number(s.sceneCount));
  if (s.aiClips != null) setAiClips(Number(s.aiClips));
  if (s.keywords != null) $('keywords').value = s.keywords;
  if (s.facts != null) $('facts').value = s.facts;

  if ($('product-lock')) { $('product-lock').checked = !!s.productLock; $('product-fields').classList.toggle('hidden', !s.productLock); }
  if (s.product) ['name', 'price', 'benefit', 'url'].forEach((k) => { if ($('product-' + k)) $('product-' + k).value = s.product[k] || ''; });
  if (s.selectedPreset) {
    selectedPreset = s.selectedPreset;
    const chip = document.querySelector('.chip[data-preset="' + s.selectedPreset + '"]');
    if (chip) { document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active')); chip.classList.add('active'); }
    renderStyleGallery(); // 복원된 카테고리의 ✨추천 배지 반영
  }
  const v = (window.__voices || []).find((x) => x.id === ($('voice')?.value));
  if (v) $('voice-state').textContent = v.tip;
  $('duration')?.dispatchEvent(new Event('input')); // studio.js 예상비용 갱신
  // 카드뉴스 입력 복원
  if (s.cardTopic != null && $('card-topic')) $('card-topic').value = s.cardTopic;
  if (s.cardCount && $('card-count')) $('card-count').value = s.cardCount;
  if (s.cardMotion && $('card-motion')) $('card-motion').value = s.cardMotion;
  if (s.cardTheme && $('card-theme')) $('card-theme').value = s.cardTheme;
  if ($('card-narration')) $('card-narration').checked = !!s.cardNarration;
  if ($('card-bgm')) $('card-bgm').checked = s.cardBgm !== false;
  if (s.cardBg && $('card-bg')) { $('card-bg').value = s.cardBg; $('card-bg').dispatchEvent(new Event('change')); }
  if (s.cardOutput) setCardOutput(s.cardOutput);
}
function resetForm() {
  if ($('url')) $('url').value = '';
  if ($('topic-input')) $('topic-input').value = '';
  if ($('topic-list')) $('topic-list').innerHTML = ''; window.__topics = [];
  if ($('topic-state')) $('topic-state').textContent = '';
  if ($('keywords')) $('keywords').value = '';
  if ($('facts')) $('facts').value = '';
  if ($('duration')) $('duration').value = '30';
  if ($('image-style')) { $('image-style').value = 'real'; renderStyleGallery(); }
  setEth('auto');
  if ($('quality')) $('quality').value = 'high';
  setSceneCount(0);
  setAiClips(0);

  if ($('product-lock')) { $('product-lock').checked = false; $('product-fields').classList.add('hidden'); }
  ['name', 'price', 'benefit', 'url'].forEach((k) => { if ($('product-' + k)) $('product-' + k).value = ''; });
  selectedPreset = null; document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
  if ($('voice')) $('voice').value = ''; if ($('voice-state')) $('voice-state').textContent = '';
  uploadedImages = []; if ($('thumbs')) $('thumbs').innerHTML = ''; if ($('images')) $('images').value = '';
  // 카드뉴스 입력 초기화
  if ($('card-topic')) $('card-topic').value = '';
  if ($('card-topic-list')) $('card-topic-list').innerHTML = ''; if ($('card-topic-state')) $('card-topic-state').textContent = '';
  if ($('card-count')) $('card-count').value = '7';
  if ($('card-bg')) { $('card-bg').value = 'solid'; $('card-bg').dispatchEvent(new Event('change')); }
  if ($('card-motion')) $('card-motion').value = 'auto';
  if ($('card-theme')) $('card-theme').value = 'light';
  if ($('card-narration')) $('card-narration').checked = false;
  if ($('card-bgm')) $('card-bgm').checked = true;
  cardImages = []; if ($('card-thumbs')) $('card-thumbs').innerHTML = ''; if ($('card-images')) $('card-images').value = '';
  setCardOutput('video');
  setModeSilent('auto');
  $('duration')?.dispatchEvent(new Event('input'));
}
$('reset-form')?.addEventListener('click', () => {
  if (!confirm('입력한 내용을 모두 지울까요? (제작 중이거나 완성된 작업엔 영향 없어요)')) return;
  localStorage.removeItem(FORM_KEY);
  resetForm();
});
['url', 'topic-input', 'duration', 'quality', 'image-style', 'keywords', 'facts', 'product-name', 'product-price', 'product-benefit', 'product-url', 'card-topic']
  .forEach((id) => { const e = $(id); if (e) e.addEventListener('input', saveFormState); });
['product-lock', 'card-count', 'card-bg', 'card-motion', 'card-theme', 'card-narration', 'card-bgm'].forEach((id) => { const e = $(id); if (e) e.addEventListener('change', saveFormState); });

// 부트스트랩: 로그인 상태 확인 후, 인증된 경우에만 카테고리·목소리 로드(비로그인 시 401→throw 방지).
(async () => {
  const needLogin = await checkAuth();
  if (!needLogin) loadCategories();
})();

// PWA 서비스워커 등록(앱 설치 가능하게) — 예전 그대로 복원.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
