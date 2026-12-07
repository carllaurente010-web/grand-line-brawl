# Emberfall Island and Boss Expansion

## Intent
Add a late-game bonus island and two distinct offline boss encounters without replacing the existing campaign or changing the game's offline-only architecture.

## Goals
- Add Emberfall Island as the next late-game island after the existing 17 island environments.
- Add Magma Warden at wave 54 and Cinder Dragon at wave 60.
- Give each boss a distinct attack pattern using existing hazard and projectile systems.
- Preserve the current campaign, local saves, combat systems, mobile controls, and performance settings.
- Keep all content self-contained in the existing HTML game.

## Non-goals
- No multiplayer, accounts, servers, networking, or online services.
- No changes to existing story milestones or existing island order.
- No external assets or libraries.

## Design
Reuse the existing island palette/decor system and boss phase framework. Emberfall gets a dedicated volcanic backdrop. Magma Warden creates timed ground eruptions that warn before activating. Cinder Dragon calls targeted falling fire meteors, with attack frequency increasing across its existing boss phases. Both use existing boss health, phase transitions, rewards, drops, and save behavior.

## Compatibility
Existing waves 1–50 and their island order remain unchanged. Emberfall is reached naturally in extended play at wave 54. The existing story ending and continue flow remain intact. All progress continues to use localStorage.
