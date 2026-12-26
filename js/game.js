/**
 * TinyTalk Game Logic Engine
 * - Weighted adaptive question sampling (prioritizes less-mastered words, no repeats in a round)
 * - Smart distractor selection (confusables first, strict unique phonics letter in phonics mode)
 * - Speech prompt builders & mastery classification for Parent Overview
 */

export const ROUND_LENGTH = 5;

export function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Computes sampling weight for adaptive spaced review.
 * Unseen or lower-streak words get higher probability while keeping rounds playful.
 */
export function getItemWeight(itemId, masteryMap = {}) {
  const rec = masteryMap[itemId];
  if (!rec || rec.seen === 0) return 6;
  const accuracy = rec.correct / Math.max(1, rec.seen);
  if (rec.streak === 0 || accuracy < 0.6) return 5;
  if (rec.streak === 1) return 3.2;
  if (rec.streak === 2) return 2;
  return 1;
}

/**
 * Weighted sampling without replacement.
 */
function weightedSampleUnique(items, count, masteryMap) {
  const remaining = items.map((item) => ({
    item,
    weight: getItemWeight(item.id, masteryMap)
  }));
  const picked = [];
  const targetCount = Math.min(count, remaining.length);

  for (let k = 0; k < targetCount; k += 1) {
    const totalWeight = remaining.reduce((sum, entry) => sum + entry.weight, 0);
    let r = Math.random() * totalWeight;
    let chosenIdx = remaining.length - 1;
    for (let i = 0; i < remaining.length; i += 1) {
      r -= remaining[i].weight;
      if (r <= 0) {
        chosenIdx = i;
        break;
      }
    }
    picked.push(remaining[chosenIdx].item);
    remaining.splice(chosenIdx, 1);
  }

  return picked;
}

/**
 * Builds distractor options for a target word.
 * Priority: target.confusables -> same category -> any other category.
 * In phonics mode, strictly forbids distractors with the same initial letter as target
 * (and prefers unique initial letters across all options).
 */
export function pickOptions(target, allItems, optionCount, mode) {
  const desiredCount = Math.max(2, Math.min(4, optionCount));
  const byId = new Map(allItems.map((it) => [it.id, it]));
  const chosen = [target];
  const chosenIds = new Set([target.id]);
  const usedPhonics = new Set([(target.phonics || '').toUpperCase()]);

  const canAdd = (candidate, strictDistinctPhonics) => {
    if (!candidate || chosenIds.has(candidate.id)) return false;
    if (mode === 'phonics') {
      const letter = (candidate.phonics || '').toUpperCase();
      if (letter === (target.phonics || '').toUpperCase()) return false;
      if (strictDistinctPhonics && usedPhonics.has(letter)) return false;
    }
    return true;
  };

  const tryAddFromList = (candidates, strictDistinctPhonics = true) => {
    for (const cand of candidates) {
      if (chosen.length >= desiredCount) break;
      if (canAdd(cand, strictDistinctPhonics)) {
        chosen.push(cand);
        chosenIds.add(cand.id);
        usedPhonics.add((cand.phonics || '').toUpperCase());
      }
    }
  };

  // 1. Confusables first (shuffled for variety)
  const confusableItems = shuffle(
    (target.confusables || []).map((id) => byId.get(id)).filter(Boolean)
  );
  tryAddFromList(confusableItems, true);

  // 2. Same-category fallback
  const sameCategory = shuffle(
    allItems.filter((it) => it.category === target.category && it.id !== target.id)
  );
  tryAddFromList(sameCategory, true);

  // 3. Cross-category fallback (still strictly unique phonics letter)
  const otherCategories = shuffle(
    allItems.filter((it) => it.category !== target.category)
  );
  tryAddFromList(otherCategories, true);

  // 4. Relaxed fallback if phonics unique across distractors wasn't enough (still never matches target letter)
  if (chosen.length < desiredCount) {
    tryAddFromList([...sameCategory, ...otherCategories], false);
  }

  return shuffle(chosen);
}

/**
 * Generates a 5-question quiz round.
 */
export function buildQuizRound({
  items,
  categoryId = 'all',
  mode = 'listen',
  optionCount = 2,
  mastery = {},
  roundSize = ROUND_LENGTH
}) {
  const pool =
    categoryId === 'all'
      ? items
      : items.filter((it) => it.category === categoryId);

  const targets = weightedSampleUnique(pool, roundSize, mastery);

  return targets.map((target) => ({
    target,
    options: pickOptions(target, items, optionCount, mode),
    wrongAttempts: 0,
    triedWrongIds: new Set(),
    solved: false
  }));
}

export function getPromptSpeech(item, mode) {
  if (mode === 'phonics') {
    return `${item.phonics} is for?`;
  }
  if (mode === 'sentence') {
    return item.sentence;
  }
  return `Where is the ${item.word}?`;
}

export function getCorrectSpeech(item, mode) {
  if (mode === 'phonics') {
    return `${item.phonics}! ${item.word}!`;
  }
  if (mode === 'sentence') {
    return `${item.word}! Awesome!`;
  }
  return `Yay! ${item.word}!`;
}

export function getMasteryStatus(record) {
  if (!record || record.seen === 0) {
    return { code: 'unseen', label: '尚未練習', stars: 0 };
  }
  const accuracy = record.correct / Math.max(1, record.seen);
  if (record.streak >= 3 || (record.correct >= 3 && accuracy >= 0.8)) {
    return { code: 'mastered', label: '已熟練', stars: 3 };
  }
  if (record.seen >= 2 && (record.streak === 0 || accuracy < 0.6)) {
    return { code: 'needs_review', label: '建議複習', stars: 1 };
  }
  return { code: 'learning', label: '練習中', stars: 2 };
}
