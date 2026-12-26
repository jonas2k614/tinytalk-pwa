/**
 * TinyTalk Local Storage & Backup Manager
 * Persists user settings, stars, unlocked stickers, crowns, and per-word mastery
 * under a single localStorage key: tinytalk_state_v1
 */

export const STORAGE_KEY = 'tinytalk_state_v1';
export const SCHEMA_VERSION = 1;

export function getDefaultOptionCount(ageLevel) {
  if (ageLevel === 3) return 4;
  if (ageLevel === 2) return 3;
  return 2;
}

export function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    settings: {
      ageLevel: 1,
      speechRate: 0.82,
      soundEffects: true,
      optionCount: 2
    },
    stats: {
      totalStars: 0,
      crowns: 0,
      unlockedStickers: []
    },
    mastery: {}
  };
}

export function sanitizeState(raw, validItemIds = null) {
  const base = createDefaultState();
  if (!raw || typeof raw !== 'object') return base;

  const validSet = validItemIds ? new Set(validItemIds) : null;

  // Settings
  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const ageLevel = [1, 2, 3].includes(Number(s.ageLevel)) ? Number(s.ageLevel) : base.settings.ageLevel;
  const rawRate = Number(s.speechRate);
  const speechRate = Number.isFinite(rawRate)
    ? Math.round(Math.min(1.0, Math.max(0.7, rawRate)) * 100) / 100
    : base.settings.speechRate;
  const soundEffects = typeof s.soundEffects === 'boolean' ? s.soundEffects : base.settings.soundEffects;
  const optionCount = [2, 3, 4].includes(Number(s.optionCount))
    ? Number(s.optionCount)
    : getDefaultOptionCount(ageLevel);

  // Stats
  const st = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const totalStars = Number.isInteger(st.totalStars) && st.totalStars >= 0 ? st.totalStars : 0;
  const crowns = Number.isInteger(st.crowns) && st.crowns >= 0 ? st.crowns : 0;
  const rawStickers = Array.isArray(st.unlockedStickers) ? st.unlockedStickers : [];
  const seenStickers = new Set();
  const unlockedStickers = [];
  for (const id of rawStickers) {
    if (typeof id !== 'string' || seenStickers.has(id)) continue;
    if (validSet && !validSet.has(id)) continue;
    seenStickers.add(id);
    unlockedStickers.push(id);
  }

  // Mastery
  const mastery = {};
  if (raw.mastery && typeof raw.mastery === 'object') {
    for (const [id, rec] of Object.entries(raw.mastery)) {
      if (validSet && !validSet.has(id)) continue;
      if (!rec || typeof rec !== 'object') continue;
      const seen = Number.isInteger(rec.seen) && rec.seen >= 0 ? rec.seen : 0;
      const correct = Number.isInteger(rec.correct) && rec.correct >= 0 ? Math.min(rec.correct, seen || rec.correct) : 0;
      const streak = Number.isInteger(rec.streak) && rec.streak >= 0 ? rec.streak : 0;
      const lastPlayedAt = typeof rec.lastPlayedAt === 'string' ? rec.lastPlayedAt : base.updatedAt;
      mastery[id] = { seen, correct, streak, lastPlayedAt };
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
    settings: {
      ageLevel,
      speechRate,
      soundEffects,
      optionCount
    },
    stats: {
      totalStars,
      crowns,
      unlockedStickers
    },
    mastery
  };
}

class StorageManager {
  constructor() {
    this.state = createDefaultState();
    this.validItemIds = null;
  }

  init(validItemIds) {
    this.validItemIds = Array.isArray(validItemIds) ? [...validItemIds] : null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        this.state = createDefaultState();
        this.save();
        return this.state;
      }
      const parsed = JSON.parse(raw);
      this.state = sanitizeState(parsed, this.validItemIds);
    } catch {
      this.state = createDefaultState();
    }
    return this.state;
  }

  getState() {
    return this.state;
  }

  save() {
    this.state.updatedAt = new Date().toISOString();
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota / private mode failures
    }
    return this.state;
  }

  updateSettings(patch) {
    const next = { ...this.state.settings, ...patch };
    if (patch.ageLevel !== undefined && patch.optionCount === undefined) {
      next.optionCount = getDefaultOptionCount(Number(patch.ageLevel));
    }
    this.state.settings = sanitizeState({ settings: next }, this.validItemIds).settings;
    return this.save();
  }

  /**
   * Records a solved quiz question.
   * Visual star is always awarded on completion; mastery correct/streak only
   * increments on first-try solves so parents see honest proficiency.
   */
  recordAttempt(itemId, { firstTryCorrect = true, awardStar = true } = {}) {
    const now = new Date().toISOString();
    const prev = this.state.mastery[itemId] || {
      seen: 0,
      correct: 0,
      streak: 0,
      lastPlayedAt: now
    };

    const nextRec = {
      seen: prev.seen + 1,
      correct: prev.correct + (firstTryCorrect ? 1 : 0),
      streak: firstTryCorrect ? prev.streak + 1 : 0,
      lastPlayedAt: now
    };

    this.state.mastery[itemId] = nextRec;
    if (awardStar) {
      this.state.stats.totalStars += 1;
    }
    this.save();
    return nextRec;
  }

  /**
   * Unlocks 1 sticker after completing a 5-question round.
   * Prefers an uncollected word from the round just played, else any uncollected word.
   * Once all 24 stickers are collected, awards a golden crown instead.
   */
  awardRoundSticker(roundItemIds, allItemIds) {
    const unlocked = new Set(this.state.stats.unlockedStickers);
    const roundCandidates = (roundItemIds || []).filter((id) => !unlocked.has(id));
    let chosen = null;

    if (roundCandidates.length > 0) {
      chosen = roundCandidates[Math.floor(Math.random() * roundCandidates.length)];
    } else {
      const remaining = (allItemIds || []).filter((id) => !unlocked.has(id));
      if (remaining.length > 0) {
        chosen = remaining[Math.floor(Math.random() * remaining.length)];
      }
    }

    if (chosen) {
      this.state.stats.unlockedStickers.push(chosen);
      this.save();
      return { type: 'sticker', itemId: chosen };
    }

    this.state.stats.crowns = (this.state.stats.crowns || 0) + 1;
    this.save();
    return { type: 'crown', crowns: this.state.stats.crowns };
  }

  exportJSON() {
    return JSON.stringify(this.state, null, 2);
  }

  importJSON(jsonText) {
    try {
      const parsed = JSON.parse(jsonText);
      if (!parsed || typeof parsed !== 'object') {
        return { ok: false, error: '檔案格式不正確（非有效 JSON 物件）' };
      }
      if (!('settings' in parsed) && !('stats' in parsed) && !('mastery' in parsed)) {
        return { ok: false, error: '找不到 TinyTalk 學習資料欄位，請確認匯入檔案' };
      }
      this.state = sanitizeState(parsed, this.validItemIds);
      this.save();
      return { ok: true, state: this.state };
    } catch {
      return { ok: false, error: 'JSON 解析失敗，請確認檔案未損毀' };
    }
  }

  resetAll() {
    this.state = createDefaultState();
    this.save();
    return this.state;
  }
}

export const storage = new StorageManager();
