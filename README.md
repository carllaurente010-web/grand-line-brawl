# Grand Line Brawl

**Grand Line Brawl** is a browser-based, single-player RPG inspired by adventurous anime-style battles. Build your roster, strengthen your heroes, explore dangerous islands, and take on increasingly powerful enemies and bosses.

The game is designed to run directly in a web browser. You can play offline with local progress, while optional account features can be used for cloud saves.

## Features

- **76 playable heroes** to collect and develop.
- **Hero progression** with levels, star upgrades, awakenings, and special abilities.
- **Distinct combat effects** including hero attacks, ultimate moves, and visual effects.
- **Island exploration and battles** with waves, challenging enemies, and boss encounters.
- **Multiple battle difficulties** with increased rewards at higher difficulties.
- **Ranked mode** with competitive-style ranks and offline battles against computer-controlled opponents.
- **Pets and upgrades** to support your team.
- **Berry Shop** with permanent progression upgrades.
- **Voyage Mastery** objectives and rewards.
- **Daily rewards and contracts** for regular progression.
- **Bounty Hunt** boss challenges.
- **Seasonal events**, including the Winterfront Christmas event when available.
- **Mobile-friendly interface** and adjustable battle speed.

## Play

Open the deployed game in a modern browser:

- **Game:** https://grand-line-brawl-gp8kvjt93-acme-f289.vercel.app

The game is built to keep its main single-player experience playable offline. Internet access is needed for online account and cloud-save features, and for loading any externally hosted resources.

## Saving Your Progress

- Local progress is stored in your browser on your device.
- Optional account sign-in and cloud-save features can help transfer progress between devices.
- Use the in-game save and restore options when available.
- Clearing browser data or switching browsers/devices can remove access to local-only saves, so keep a backup when possible.

## Project Structure

The project keeps the browser entry point small and stores the main assets separately:

```text
grand-line-brawl/
├── index.html
├── css/
│   └── style.css
└── js/
    └── game.js
```

- `index.html` loads the game.
- `css/style.css` contains the interface and visual styling.
- `js/game.js` contains the game logic and systems.

## Technology

- HTML
- CSS
- JavaScript
- HTML Canvas for game rendering
- Vercel for deployment
- Supabase for optional account and cloud-save functionality

## Development Notes

Grand Line Brawl is an ongoing project. Features, balance, events, and interface details may change as the game is updated.

This repository contains the game source code. Contributions and bug reports should include clear steps to reproduce an issue, the browser/device used, and any error message shown.

---

**Have fun exploring the Grand Line!**
