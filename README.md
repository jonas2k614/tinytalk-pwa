# TinyTalk — Preschool English Learning PWA

An offline-first, ad-free, zero-dependency mobile PWA game designed for 4.5–6 year old English learners.

**Live App (GitHub Pages):** https://jonas2k614.github.io/tinytalk-pwa/

## Features
- **3-Zone Portrait Mobile Layout (`100dvh`, zero scroll)**: Built for small hands with global 450ms tap protection and disabled zoom/text selection.
- **3 Kid-Friendly Modes**:
  1. **Explore (點讀圖鑑)**: Tap large storybook SVGs to hear English words (first letter highlighted) and tap the `💬` bubble to hear picture-book sentences, with swipe navigation.
  2. **Listen & Find (聽音尋寶)**: 5-question adaptive rounds (`Where is the ...?`) with smart distractors, positive reinforcement, and gentle anti-frustration hints.
  3. **ABC & Story (進階挑戰)**: Switch between giant-letter **Phonics** (`A is for...?` with strict unique-letter distractors) and **Sentence** listening challenges.
- **Sticker Wall & Local Backup**: Collect all 60 picture-book word stickers across 10 themes (Fruits, Animals, Colors, Daily, Vehicles, Food, Nature, Body, Toys, Numbers) plus golden crowns after completing the set, stored locally in `localStorage` (`tinytalk_state_v1`) with JSON export/import.
- **2-Second Long-Press Parent Gate (繁體中文)**: Adjust age preset (4/5/6歲), card count (2/3/4), speech speed (`0.70x–1.00x`) with voice preview, SFX toggle, per-word mastery overview, and backup/reset tools.
- **100% Offline PWA**: Pre-caches all app files, `data/vocab_db.json`, icons, and all 60 SVGs (`tinytalk-v2`) with a split Cache-First / Network-First (2s timeout) Service Worker.

## Extending Vocabulary
Edit `./data/vocab_db.json` and place matching SVG artwork in `./assets/images/` (missing images automatically degrade to `fallbackEmoji`). Increment `CACHE_NAME` in `./sw.js` and add new image paths to `PRECACHE_ASSETS` when shipping new words.
