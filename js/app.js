/**
 * TinyTalk Main Application Controller
 * - SPA View Router (Welcome / Home / Picker / Explore / Quiz / Celebrate / Stickers / Parent)
 * - Global 450ms tap-protection cooldown
 * - 2-second long-press Parent Gate with circular progress ring
 * - Service Worker registration and update prompt
 */

import { audio } from './audio.js';
import { storage } from './storage.js';
import {
  ROUND_LENGTH,
  buildQuizRound,
  getPromptSpeech,
  getCorrectSpeech,
  getMasteryStatus
} from './game.js';

const TAP_COOLDOWN_MS = 450;
const PARENT_HOLD_MS = 2000;
const RING_CIRCUMFERENCE = 2 * Math.PI * 20; // r = 20

const state = {
  db: null,
  itemsById: new Map(),
  categoriesById: new Map(),
  currentView: 'welcome',
  tapLockedUntil: 0,

  // Picker state
  pickerMode: 'explore', // 'explore' | 'listen' | 'challenge'
  challengeSubmode: 'phonics', // 'phonics' | 'sentence'

  // Explore state
  exploreCategoryId: 'fruits',
  exploreItems: [],
  exploreIndex: 0,

  // Quiz state
  quizMode: 'listen', // 'listen' | 'phonics' | 'sentence'
  quizCategoryId: 'all',
  quizQuestions: [],
  quizIndex: 0,
  quizAdvancing: false,

  // Celebration state
  lastRewardItem: null,

  // Toast timer
  toastTimer: null,

  // SW waiting worker
  waitingWorker: null
};

const $ = (id) => document.getElementById(id);

/* ==================== HELPERS ==================== */

function isTapLocked() {
  const now = performance.now();
  if (now < state.tapLockedUntil) return true;
  state.tapLockedUntil = now + TAP_COOLDOWN_MS;
  return false;
}

function showToast(message, duration = 2000) {
  const toast = $('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.remove('is-hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.classList.add('is-hidden');
  }, duration);
}

/**
 * Renders local SVG with automatic graceful degradation to fallbackEmoji if image fails.
 */
function renderArtwork(container, item) {
  container.innerHTML = '';
  const img = document.createElement('img');
  img.className = 'vocab-img';
  img.src = item.image;
  img.alt = item.word;
  img.draggable = false;
  img.decoding = 'async';

  img.addEventListener('error', () => {
    container.innerHTML = '';
    const emojiEl = document.createElement('span');
    emojiEl.className = 'vocab-fallback-emoji';
    emojiEl.setAttribute('aria-label', item.word);
    emojiEl.textContent = item.fallbackEmoji || '✨';
    container.appendChild(emojiEl);
  });

  container.appendChild(img);
}

function showView(viewName) {
  audio.stopSpeech();
  state.currentView = viewName;
  document.querySelectorAll('.view').forEach((el) => {
    el.classList.toggle('is-active', el.id === `view-${viewName}`);
  });

  if (viewName === 'home') {
    refreshHomeUI();
  } else if (viewName === 'stickers') {
    renderStickerWall();
  } else if (viewName === 'parent') {
    renderParentSettings();
  }
}

function triggerStarBurst(anchorEl) {
  const layer = $('burst-layer');
  if (!layer || !anchorEl) return;
  const appRect = $('app').getBoundingClientRect();
  const rect = anchorEl.getBoundingClientRect();
  const cx = rect.left - appRect.left + rect.width / 2;
  const cy = rect.top - appRect.top + rect.height / 2;

  const symbols = ['⭐', '✨', '🌟', '💛', '🎉'];
  for (let i = 0; i < 9; i += 1) {
    const p = document.createElement('span');
    p.className = 'star-particle';
    p.textContent = symbols[i % symbols.length];
    const angle = (Math.PI * 2 * i) / 9 + (Math.random() * 0.35 - 0.17);
    const dist = 62 + Math.random() * 58;
    p.style.left = `${cx}px`;
    p.style.top = `${cy}px`;
    p.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
    p.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
    layer.appendChild(p);
    setTimeout(() => p.remove(), 900);
  }
}

function spawnConfetti() {
  const container = $('celebrate-confetti');
  if (!container) return;
  container.innerHTML = '';
  const colors = ['#FF6B6B', '#FFD93D', '#4ECDC4', '#6C5CE7', '#51CF66', '#FF922B'];
  for (let i = 0; i < 28; i += 1) {
    const piece = document.createElement('div');
    piece.className = 'confetti-piece';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.backgroundColor = colors[i % colors.length];
    piece.style.animationDelay = `${(Math.random() * 0.7).toFixed(2)}s`;
    piece.style.animationDuration = `${(1.8 + Math.random() * 1.1).toFixed(2)}s`;
    container.appendChild(piece);
  }
}

/* ==================== HOME HUB ==================== */

function refreshHomeUI() {
  const userState = storage.getState();
  const totalWords = state.db ? state.db.items.length : 24;

  $('home-star-count').textContent = String(userState.stats.totalStars);
  const crowns = userState.stats.crowns || 0;
  $('home-crown-count').textContent = String(crowns);
  $('home-crown-pill').classList.toggle('is-hidden', crowns <= 0);
  $('home-sticker-progress').textContent = `${userState.stats.unlockedStickers.length} / ${totalWords}`;

  // Highlight recommended mode based on ageLevel
  const age = userState.settings.ageLevel;
  const listenBtn = $('mode-btn-listen');
  const challengeBtn = $('mode-btn-challenge');
  const recListen = age === 1;
  const recChallenge = age >= 2;

  listenBtn.classList.toggle('is-recommended', recListen);
  listenBtn.querySelector('.recommend-badge').classList.toggle('is-hidden', !recListen);

  challengeBtn.classList.toggle('is-recommended', recChallenge);
  challengeBtn.querySelector('.recommend-badge').classList.toggle('is-hidden', !recChallenge);
}

/* ==================== CATEGORY / SUBMODE PICKER ==================== */

function openPicker(mode) {
  state.pickerMode = mode;
  const userState = storage.getState();

  const titleEl = $('picker-title');
  const submodeBar = $('challenge-submode-bar');
  const allBtn = $('picker-all-btn');

  if (mode === 'explore') {
    titleEl.textContent = '📖 Explore';
    submodeBar.classList.add('is-hidden');
    allBtn.classList.add('is-hidden');
  } else if (mode === 'listen') {
    titleEl.textContent = '🎧 Listen & Find';
    submodeBar.classList.add('is-hidden');
    allBtn.classList.remove('is-hidden');
  } else {
    titleEl.textContent = '🔤 ABC & Story';
    state.challengeSubmode = userState.settings.ageLevel === 3 ? 'sentence' : 'phonics';
    syncSubmodeButtons();
    submodeBar.classList.remove('is-hidden');
    allBtn.classList.remove('is-hidden');
  }

  const grid = $('picker-grid');
  grid.innerHTML = '';
  for (const cat of state.db.categories) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'category-card';
    if (cat.color.toUpperCase() === '#FFD93D') {
      btn.classList.add('is-light-bg');
    }
    btn.style.backgroundColor = cat.color;
    btn.dataset.category = cat.id;
    btn.innerHTML = `
      <span class="cat-emoji" aria-hidden="true">${cat.emoji}</span>
      <span class="cat-label">${cat.label}</span>
    `;
    btn.addEventListener('click', () => {
      if (isTapLocked()) return;
      audio.playTap();
      launchCategorySelection(cat.id);
    });
    grid.appendChild(btn);
  }

  showView('picker');
}

function syncSubmodeButtons() {
  document.querySelectorAll('#challenge-submode-bar .submode-btn').forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.submode === state.challengeSubmode);
  });
}

function launchCategorySelection(categoryId) {
  if (state.pickerMode === 'explore') {
    startExplore(categoryId);
  } else if (state.pickerMode === 'listen') {
    startQuiz('listen', categoryId);
  } else {
    startQuiz(state.challengeSubmode, categoryId);
  }
}

/* ==================== MODE 1: EXPLORE ==================== */

function startExplore(categoryId) {
  state.exploreCategoryId = categoryId;
  state.exploreItems = state.db.items.filter((it) => it.category === categoryId);
  state.exploreIndex = 0;

  const cat = state.categoriesById.get(categoryId);
  $('explore-topic-emoji').textContent = cat ? cat.emoji : '📖';

  showView('explore');
  renderExploreCard(true);
}

function renderExploreCard(autoSpeak = false) {
  const item = state.exploreItems[state.exploreIndex];
  if (!item) return;

  // Progress dots
  const dotsWrap = $('explore-dots');
  dotsWrap.innerHTML = '';
  state.exploreItems.forEach((_, idx) => {
    const dot = document.createElement('span');
    dot.className = `progress-dot${idx === state.exploreIndex ? ' is-current' : ''}`;
    dotsWrap.appendChild(dot);
  });

  // Artwork & highlighted first-letter word
  renderArtwork($('explore-art'), item);
  const firstChar = item.word.charAt(0);
  const restChars = item.word.slice(1);
  $('explore-word').innerHTML = `<span class="first-letter">${firstChar}</span>${restChars}`;
  $('explore-sentence-text').textContent = item.sentence;

  if (autoSpeak) {
    speakExploreWord(false);
  }
}

function speakExploreWord(bounce = true) {
  const item = state.exploreItems[state.exploreIndex];
  if (!item) return;

  if (bounce) {
    const card = $('explore-card');
    card.classList.remove('is-bouncing');
    void card.offsetWidth;
    card.classList.add('is-bouncing');
  }

  const speaker = $('btn-explore-speak');
  speaker.classList.remove('is-pulsing');
  void speaker.offsetWidth;
  speaker.classList.add('is-pulsing');

  audio.speak(item.word);
}

function speakExploreSentence() {
  const item = state.exploreItems[state.exploreIndex];
  if (!item) return;

  const btn = $('explore-sentence-btn');
  btn.classList.add('is-speaking');
  setTimeout(() => btn.classList.remove('is-speaking'), 700);

  audio.speak(item.sentence);
}

function stepExplore(delta) {
  const len = state.exploreItems.length;
  if (!len) return;
  state.exploreIndex = (state.exploreIndex + delta + len) % len;
  audio.playPageTurn();
  renderExploreCard(true);
}

/* ==================== MODES 2 & 3: QUIZ ==================== */

function startQuiz(mode, categoryId) {
  const userState = storage.getState();
  state.quizMode = mode;
  state.quizCategoryId = categoryId;
  state.quizIndex = 0;
  state.quizAdvancing = false;
  state.quizQuestions = buildQuizRound({
    items: state.db.items,
    categoryId,
    mode,
    optionCount: userState.settings.optionCount,
    mastery: userState.mastery,
    roundSize: ROUND_LENGTH
  });

  const badge = $('quiz-mode-badge');
  badge.textContent = mode === 'phonics' ? '🔤' : mode === 'sentence' ? '💬' : '🎧';

  showView('quiz');
  renderQuizQuestion();
}

function renderQuizStars() {
  const wrap = $('quiz-stars');
  wrap.innerHTML = '';
  for (let i = 0; i < state.quizQuestions.length; i += 1) {
    const star = document.createElement('span');
    star.className = `q-star${state.quizQuestions[i].solved ? ' is-filled' : ''}`;
    star.textContent = '⭐';
    wrap.appendChild(star);
  }
}

function speakQuizPrompt() {
  const q = state.quizQuestions[state.quizIndex];
  if (!q) return;

  const speaker = $('btn-quiz-speak');
  speaker.classList.remove('is-pulsing');
  void speaker.offsetWidth;
  speaker.classList.add('is-pulsing');

  audio.speak(getPromptSpeech(q.target, state.quizMode));
}

function renderQuizQuestion() {
  const q = state.quizQuestions[state.quizIndex];
  if (!q) return;

  state.quizAdvancing = false;
  renderQuizStars();

  // Phonics giant initial letter banner
  const phonicsBanner = $('phonics-banner');
  if (state.quizMode === 'phonics') {
    $('phonics-letter').textContent = q.target.phonics;
    phonicsBanner.classList.remove('is-hidden');
  } else {
    phonicsBanner.classList.add('is-hidden');
  }

  // Cards grid
  const grid = $('quiz-grid');
  grid.dataset.count = String(q.options.length);
  grid.innerHTML = '';

  for (const opt of q.options) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'quiz-option-card';
    card.dataset.itemId = opt.id;
    card.setAttribute('aria-label', opt.word);
    renderArtwork(card, opt);

    card.addEventListener('click', () => handleQuizChoice(opt, card));
    grid.appendChild(card);
  }

  // Slight pause after screen paint before speaking prompt
  setTimeout(() => {
    if (state.currentView === 'quiz' && !q.solved) {
      speakQuizPrompt();
    }
  }, 180);
}

function handleQuizChoice(option, cardEl) {
  const q = state.quizQuestions[state.quizIndex];
  if (!q || q.solved || state.quizAdvancing) return;
  if (q.triedWrongIds.has(option.id)) return;
  if (isTapLocked()) return;

  if (option.id === q.target.id) {
    // Correct!
    q.solved = true;
    state.quizAdvancing = true;

    cardEl.classList.remove('is-hint-glow');
    cardEl.classList.add('is-correct');
    triggerStarBurst(cardEl);
    audio.playCorrect();

    const firstTryCorrect = q.wrongAttempts === 0;
    storage.recordAttempt(q.target.id, {
      firstTryCorrect,
      awardStar: true
    });
    renderQuizStars();

    setTimeout(() => {
      if (state.currentView === 'quiz') {
        audio.speak(getCorrectSpeech(q.target, state.quizMode));
      }
    }, 220);

    setTimeout(() => {
      if (state.currentView !== 'quiz') return;
      if (state.quizIndex + 1 < state.quizQuestions.length) {
        state.quizIndex += 1;
        renderQuizQuestion();
      } else {
        finishQuizRound();
      }
    }, 1450);
  } else {
    // Wrong — gentle, non-punitive feedback + anti-frustration scaffolding
    q.wrongAttempts += 1;
    q.triedWrongIds.add(option.id);

    audio.playWrong();
    cardEl.classList.add('is-wrong-shake');
    cardEl.disabled = true;

    setTimeout(() => {
      cardEl.classList.remove('is-wrong-shake');
      cardEl.classList.add('is-tried');
    }, 420);

    const remainingUntried = q.options.length - q.triedWrongIds.size;
    if (q.wrongAttempts >= 2 || remainingUntried <= 1) {
      // Gently highlight the right answer and replay prompt
      const targetCard = document.querySelector(
        `#quiz-grid .quiz-option-card[data-item-id="${q.target.id}"]`
      );
      if (targetCard) {
        targetCard.classList.add('is-hint-glow');
      }
      setTimeout(() => {
        if (state.currentView === 'quiz' && !q.solved) {
          audio.speak(getPromptSpeech(q.target, state.quizMode));
        }
      }, 260);
    } else {
      audio.speak('Try again!');
    }
  }
}

function finishQuizRound() {
  const roundItemIds = state.quizQuestions.map((q) => q.target.id);
  const allItemIds = state.db.items.map((it) => it.id);
  const reward = storage.awardRoundSticker(roundItemIds, allItemIds);

  const tagEl = $('celebrate-reward-badge');
  const artEl = $('celebrate-reward-art');
  const nameEl = $('celebrate-reward-name');

  if (reward.type === 'sticker') {
    const item = state.itemsById.get(reward.itemId);
    state.lastRewardItem = item || null;
    tagEl.textContent = 'NEW STICKER!';
    if (item) {
      renderArtwork(artEl, item);
      nameEl.textContent = item.word;
    }
  } else {
    state.lastRewardItem = null;
    tagEl.textContent = `ALL ${allItemIds.length} COLLECTED!`;
    artEl.innerHTML = '<span class="vocab-fallback-emoji" aria-label="Golden Crown">👑</span>';
    nameEl.textContent = `Crown #${reward.crowns}`;
  }

  showView('celebrate');
  spawnConfetti();
  audio.playCelebrate();
  setTimeout(() => {
    if (state.currentView === 'celebrate') {
      if (state.lastRewardItem) {
        audio.playStickerUnlock();
        audio.speak(`Awesome! New sticker! ${state.lastRewardItem.word}!`);
      } else {
        audio.speak('Awesome! You won a golden crown!');
      }
    }
  }, 550);
}

/* ==================== STICKER WALL ==================== */

function renderStickerWall() {
  const userState = storage.getState();
  const unlockedSet = new Set(userState.stats.unlockedStickers);
  const total = state.db.items.length;

  $('sticker-wall-counter').textContent = `🏆 ${unlockedSet.size} / ${total}`;
  const crowns = userState.stats.crowns || 0;
  $('sticker-crown-num').textContent = String(crowns);
  $('sticker-wall-crowns').classList.toggle('is-hidden', crowns <= 0);

  const grid = $('sticker-grid');
  grid.innerHTML = '';

  for (const cat of state.db.categories) {
    const catItems = state.db.items.filter((it) => it.category === cat.id);
    const unlockedInCat = catItems.filter((it) => unlockedSet.has(it.id)).length;

    const section = document.createElement('section');
    section.className = 'sticker-section';

    const header = document.createElement('div');
    header.className = 'sticker-cat-header';
    header.innerHTML = `
      <span class="sticker-cat-name">${cat.emoji} ${cat.label}</span>
      <span class="sticker-cat-count">${unlockedInCat} / ${catItems.length}</span>
    `;
    section.appendChild(header);

    const catGrid = document.createElement('div');
    catGrid.className = 'sticker-cat-grid';

    for (const item of catItems) {
      const unlocked = unlockedSet.has(item.id);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `sticker-tile ${unlocked ? 'is-unlocked' : 'is-locked'}`;
      tile.setAttribute('aria-label', unlocked ? item.word : 'Locked sticker');

      const artWrap = document.createElement('div');
      artWrap.className = 'sticker-art';
      renderArtwork(artWrap, item);

      const wordEl = document.createElement('span');
      wordEl.className = 'sticker-word';
      wordEl.textContent = unlocked ? item.word : '? ? ?';

      tile.appendChild(artWrap);
      tile.appendChild(wordEl);

      tile.addEventListener('click', () => {
        if (!unlocked) {
          if (isTapLocked()) return;
          audio.playTap();
          return;
        }
        if (isTapLocked()) return;
        audio.playTap();
        tile.classList.remove('is-bouncing');
        void tile.offsetWidth;
        tile.classList.add('is-bouncing');
        audio.speak(item.word);
      });

      catGrid.appendChild(tile);
    }

    section.appendChild(catGrid);
    grid.appendChild(section);
  }
}

/* ==================== PARENT SETTINGS & LEARNING OVERVIEW ==================== */

function renderParentSettings() {
  const userState = storage.getState();
  const { ageLevel, speechRate, soundEffects, optionCount } = userState.settings;

  document.querySelectorAll('#setting-age-group .seg-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.age) === ageLevel);
  });

  document.querySelectorAll('#setting-options-group .seg-btn').forEach((btn) => {
    btn.classList.toggle('is-active', Number(btn.dataset.options) === optionCount);
  });

  $('setting-rate-slider').value = speechRate.toFixed(2);
  $('setting-rate-val').textContent = `${speechRate.toFixed(2)}x`;
  $('setting-sfx-toggle').checked = soundEffects;

  // KPI & Per-Word Mastery Overview
  let masteredCount = 0;
  let reviewCount = 0;

  const listEl = $('parent-mastery-list');
  listEl.innerHTML = '';

  for (const cat of state.db.categories) {
    const groupWrap = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'mastery-cat-title';
    title.textContent = `${cat.emoji} ${cat.labelZh || cat.label} (${cat.label})`;
    groupWrap.appendChild(title);

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'mastery-items';

    const catItems = state.db.items.filter((it) => it.category === cat.id);
    for (const item of catItems) {
      const rec = userState.mastery[item.id] || { seen: 0, correct: 0, streak: 0 };
      const status = getMasteryStatus(rec);
      if (status.code === 'mastered') masteredCount += 1;
      if (status.code === 'needs_review') reviewCount += 1;

      const row = document.createElement('div');
      row.className = 'mastery-row';
      row.innerHTML = `
        <span class="mastery-word-info">
          <span>${item.fallbackEmoji}</span>
          <span>${item.word}</span>
        </span>
        <span class="mastery-stats">
          <span>${rec.seen > 0 ? `${rec.correct}/${rec.seen}` : '—'}</span>
          <span class="mastery-badge badge-${status.code}">${status.label}</span>
        </span>
      `;
      itemsWrap.appendChild(row);
    }

    groupWrap.appendChild(itemsWrap);
    listEl.appendChild(groupWrap);
  }

  $('kpi-stars').textContent = String(userState.stats.totalStars);
  $('kpi-stickers').textContent = `${userState.stats.unlockedStickers.length}/${state.db.items.length}`;
  $('kpi-mastered').textContent = String(masteredCount);
  $('kpi-review').textContent = String(reviewCount);
}

function showBackupStatus(message, isOk) {
  const el = $('backup-status');
  el.textContent = message;
  el.classList.remove('is-hidden', 'is-ok', 'is-error');
  el.classList.add(isOk ? 'is-ok' : 'is-error');
}

function handleExportJSON() {
  const content = storage.exportJSON();
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const dateStr = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tinytalk-backup-${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showBackupStatus('已匯出本機 JSON 備份檔！', true);
}

function handleImportFile(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    const res = storage.importJSON(String(reader.result || ''));
    if (res.ok) {
      audio.configure(res.state.settings);
      renderParentSettings();
      showBackupStatus('匯入成功！星星、貼紙與熟練度已完整還原。', true);
    } else {
      showBackupStatus(res.error || '匯入失敗', false);
    }
  };
  reader.onerror = () => {
    showBackupStatus('讀取檔案時發生錯誤，請重試。', false);
  };
  reader.readAsText(file);
}

/* ==================== 2-SECOND LONG-PRESS PARENT GATE ==================== */

function bindParentGateButtons() {
  document.querySelectorAll('[data-parent-gate]').forEach((btn) => {
    const ring = btn.querySelector('.gate-ring-progress');
    let rafId = null;
    let startTime = 0;
    let triggered = false;
    let activePointerId = null;

    const resetRing = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (ring) {
        ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
      }
    };

    const tick = (now) => {
      const elapsed = now - startTime;
      const ratio = Math.min(1, elapsed / PARENT_HOLD_MS);
      if (ring) {
        ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - ratio));
      }
      if (ratio >= 1) {
        triggered = true;
        activePointerId = null;
        resetRing();
        audio.unlock();
        audio.playTap();
        showView('parent');
        return;
      }
      rafId = requestAnimationFrame(tick);
    };

    const onStart = (e) => {
      e.preventDefault();
      if (activePointerId !== null) return;
      activePointerId = e.pointerId ?? 'mouse';
      triggered = false;
      startTime = performance.now();
      resetRing();
      rafId = requestAnimationFrame(tick);
    };

    const onEnd = (e) => {
      if (activePointerId === null) return;
      if (e.pointerId !== undefined && e.pointerId !== activePointerId) return;
      const held = performance.now() - startTime;
      activePointerId = null;
      resetRing();
      if (!triggered && held < PARENT_HOLD_MS) {
        showToast('長按 2 秒進入家長設定 🔒', 1800);
      }
    };

    btn.addEventListener('pointerdown', onStart);
    btn.addEventListener('pointerup', onEnd);
    btn.addEventListener('pointercancel', onEnd);
    btn.addEventListener('pointerleave', onEnd);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });
}

/* ==================== EXPLORE SWIPE GESTURE ==================== */

function bindExploreSwipe() {
  const stage = $('explore-stage');
  if (!stage) return;
  let startX = 0;
  let startY = 0;
  let tracking = false;

  stage.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) return;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    tracking = true;
  }, { passive: true });

  stage.addEventListener('touchend', (e) => {
    if (!tracking || !e.changedTouches.length) return;
    tracking = false;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      if (isTapLocked()) return;
      stepExplore(dx < 0 ? 1 : -1);
    }
  }, { passive: true });
}

/* ==================== EVENT BINDINGS ==================== */

function bindEvents() {
  // Welcome PLAY button (mobile audio unlock)
  $('btn-start-play').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.unlock();
    audio.playCelebrate();
    showView('home');
    setTimeout(() => {
      if (state.currentView === 'home') {
        audio.speak("Hi! Let's play TinyTalk!");
      }
    }, 260);
  });

  // Home mode buttons
  $('mode-btn-explore').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.unlock();
    audio.playTap();
    openPicker('explore');
  });

  $('mode-btn-listen').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.unlock();
    audio.playTap();
    openPicker('listen');
  });

  $('mode-btn-challenge').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.unlock();
    audio.playTap();
    openPicker('challenge');
  });

  $('btn-open-stickers').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.unlock();
    audio.playTap();
    showView('stickers');
  });

  // Generic navigation back to home
  document.querySelectorAll('[data-nav="home"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isTapLocked()) return;
      audio.playTap();
      showView('home');
    });
  });

  // Picker submode buttons (ABC vs Story)
  document.querySelectorAll('#challenge-submode-bar .submode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.playTap();
      state.challengeSubmode = btn.dataset.submode;
      syncSubmodeButtons();
    });
  });

  // Picker "All Mix" button
  $('picker-all-btn').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    launchCategorySelection('all');
  });

  // Explore interactions
  $('explore-card').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    speakExploreWord(true);
  });

  $('explore-sentence-btn').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    speakExploreSentence();
  });

  $('btn-explore-speak').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    speakExploreWord(true);
  });

  $('btn-explore-prev').addEventListener('click', () => {
    if (isTapLocked()) return;
    stepExplore(-1);
  });

  $('btn-explore-next').addEventListener('click', () => {
    if (isTapLocked()) return;
    stepExplore(1);
  });

  $('explore-topic-btn').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    openPicker('explore');
  });

  // Quiz interactions
  $('btn-quiz-speak').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    speakQuizPrompt();
  });

  $('btn-quiz-home').addEventListener('click', () => {
    audio.playTap();
    $('modal-exit-quiz').classList.remove('is-hidden');
  });

  $('btn-exit-cancel').addEventListener('click', () => {
    audio.playTap();
    $('modal-exit-quiz').classList.add('is-hidden');
  });

  $('btn-exit-confirm').addEventListener('click', () => {
    audio.playTap();
    $('modal-exit-quiz').classList.add('is-hidden');
    showView('home');
  });

  // Celebration interactions
  $('celebrate-reward-card').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    if (state.lastRewardItem) {
      audio.speak(state.lastRewardItem.word);
    } else {
      audio.speak('Golden crown!');
    }
  });

  $('btn-play-again').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    startQuiz(state.quizMode, state.quizCategoryId);
  });

  $('btn-celebrate-stickers').addEventListener('click', () => {
    if (isTapLocked()) return;
    audio.playTap();
    showView('stickers');
  });

  // Parent Settings controls
  document.querySelectorAll('#setting-age-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ageLevel = Number(btn.dataset.age);
      const updated = storage.updateSettings({ ageLevel });
      audio.configure(updated.settings);
      renderParentSettings();
    });
  });

  document.querySelectorAll('#setting-options-group .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const optionCount = Number(btn.dataset.options);
      const updated = storage.updateSettings({ optionCount });
      audio.configure(updated.settings);
      renderParentSettings();
    });
  });

  $('setting-rate-slider').addEventListener('input', (e) => {
    const rate = Number(e.target.value);
    $('setting-rate-val').textContent = `${rate.toFixed(2)}x`;
    const updated = storage.updateSettings({ speechRate: rate });
    audio.configure(updated.settings);
  });

  $('btn-test-voice').addEventListener('click', () => {
    audio.unlock();
    audio.speak('I see a red apple.');
  });

  $('setting-sfx-toggle').addEventListener('change', (e) => {
    const updated = storage.updateSettings({ soundEffects: e.target.checked });
    audio.configure(updated.settings);
    if (e.target.checked) {
      audio.playTap();
    }
  });

  $('btn-export-json').addEventListener('click', handleExportJSON);
  $('input-import-json').addEventListener('change', handleImportFile);

  $('btn-reset-progress').addEventListener('click', () => {
    $('modal-reset-confirm').classList.remove('is-hidden');
  });

  $('btn-reset-cancel').addEventListener('click', () => {
    $('modal-reset-confirm').classList.add('is-hidden');
  });

  $('btn-reset-yes').addEventListener('click', () => {
    const reset = storage.resetAll();
    audio.configure(reset.settings);
    $('modal-reset-confirm').classList.add('is-hidden');
    renderParentSettings();
    showBackupStatus('已清除所有學習進度並恢復預設設定。', true);
  });

  // SW Update reload button
  $('btn-sw-reload').addEventListener('click', () => {
    if (state.waitingWorker) {
      state.waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  });

  bindParentGateButtons();
  bindExploreSwipe();
}

/* ==================== SERVICE WORKER REGISTRATION ==================== */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });

      const showUpdate = (worker) => {
        state.waitingWorker = worker;
        $('sw-update-bar').classList.remove('is-hidden');
      };

      if (reg.waiting) {
        showUpdate(reg.waiting);
      }

      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdate(newWorker);
          }
        });
      });
    } catch {
      // Service Worker registration can fail on non-HTTPS or restricted contexts; app still works
    }
  });
}

/* ==================== BOOTSTRAP ==================== */

async function boot() {
  try {
    const res = await fetch('./data/vocab_db.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    state.db = await res.json();
  } catch (err) {
    console.error('Failed to load vocab_db.json:', err);
    showToast('載入題庫失敗，請重新整理頁面', 4000);
    return;
  }

  state.db.categories.forEach((c) => state.categoriesById.set(c.id, c));
  state.db.items.forEach((it) => state.itemsById.set(it.id, it));

  const saved = storage.init(state.db.items.map((it) => it.id));
  audio.configure(saved.settings);

  bindEvents();
  refreshHomeUI();
  registerServiceWorker();
}

boot();
