import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { computeWaveDifficulty, buildScalingTable, MAX_PLAYERS } from '../server/scaling.js';
import { RoomManager } from '../server/roomManager.js';
import { CELL_W, CELL_H } from '../server/gameEngine.js';
import { createAppServer } from '../server/index.js';

test('Dynamic scaling engine covers 1 to 10 devices monotonically with safe caps', () => {
  const table = buildScalingTable(1);
  assert.equal(table.length, MAX_PLAYERS);
  assert.equal(table[0].tier.id, 'solo');
  assert.equal(table[0].spyChance, 0);
  assert.equal(table[1].tier.id, 'duo-trio');
  assert.ok(table[1].spyChance > 0);
  assert.equal(table[3].tier.id, 'squad');
  assert.equal(table[5].tier.id, 'platoon');
  assert.equal(table[9].tier.id, 'armada');

  for (let i = 1; i < table.length; i += 1) {
    assert.ok(table[i].teamMaxHp > table[i - 1].teamMaxHp, 'teamMaxHp grows with players');
    assert.ok(table[i].hpMult > table[i - 1].hpMult, 'enemy hpMult grows with players');
    assert.ok(table[i].enemyCount >= table[i - 1].enemyCount, 'enemy count grows with players');
    assert.ok(table[i].speedMult <= 1.65, 'speed stays bounded for Wi-Fi fairness');
    assert.ok(table[i].spawnIntervalMs >= 320, 'spawn interval respects safe floor');
  }

  // Boss wave cadence: every 4 waves for 4+ players, every 5 waves for 1-3 players
  assert.equal(computeWaveDifficulty(2, 5).isBossWave, true);
  assert.equal(computeWaveDifficulty(2, 4).isBossWave, false);
  assert.equal(computeWaveDifficulty(6, 4).isBossWave, true);
  assert.ok(computeWaveDifficulty(10, 4).bossHp > computeWaveDifficulty(4, 4).bossHp);
});

test('RoomManager enforces 10-player cap and places all players on the shared battlefield', () => {
  const rm = new RoomManager();
  const { room, player: host } = rm.createRoom({ hostName: 'P1' });

  for (let i = 2; i <= 10; i += 1) {
    const res = rm.addPlayer(room.code, { name: `P${i}` });
    assert.ok(res.player, `Player ${i} should join`);
  }
  const eleventh = rm.addPlayer(room.code, { name: 'P11' });
  assert.ok(eleventh.error, '11th player must be rejected');

  const metrics = room.engine.getLayoutMetrics();
  assert.equal(metrics.layout, 'shared');
  assert.equal(metrics.cols, 1);
  assert.equal(metrics.rows, 1);
  assert.equal(metrics.worldW, CELL_W);
  assert.equal(metrics.worldH, CELL_H);

  rm.startMatch(room.code, host.id);
  const players = room.engine.getActivePlayers();
  assert.equal(players.length, 10);
  for (const p of players) {
    assert.equal(p.viewX, 0);
    assert.equal(p.viewY, 0);
    assert.ok(p.x > 0 && p.x < CELL_W, 'Every player spawns inside the shared arena width');
  }
});

test('Shared arena enforces color-locked Spy rules and credits teammate cover assists', () => {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({ hostName: 'P1', shipId: 'square' });
  const { player: p2 } = rm.addPlayer(room.code, { name: 'P2', shipId: 'triangle' });

  rm.startMatch(room.code, p1.id);
  const engine = room.engine;
  engine.waveEnemiesRemainingToSpawn = 0;
  engine.enemies = [];
  engine.bullets = [];

  // Position P1 on the left and P2 on the right of the shared battlefield
  p1.x = 80;
  p1.y = 620;
  p2.x = 380;
  p2.y = 620;

  // Place a Spy locked to Player 1 right in front of Player 2 (threatening P2)
  engine.enemies.push({
    id: 999,
    kind: 'spy',
    x: 380,
    y: 520,
    vx: 0,
    vy: 0,
    dirY: 1,
    radius: 22,
    hp: 30,
    maxHp: 30,
    color: p1.color.hex,
    spyOwnerId: p1.id,
    spyColor: p1.color.hex,
    scoreValue: 250,
    shootTimer: 999,
    wobblePhase: 0,
    hitFlash: 0,
  });

  // Player 2 (wrong color) shoots it -> deflected, HP untouched
  engine.bullets.push({
    id: 1,
    ownerId: p2.id,
    ownerSlot: p2.slot,
    color: p2.color.hex,
    x: 380,
    y: 545,
    vx: 0,
    vy: -600,
    radius: 6,
    damage: 40,
    pierce: 1,
    splashRadius: 0,
    charged: false,
    healsCoreOnKill: 0,
    hitIds: new Set(),
    ttl: 2,
  });

  engine.updateBullets(1 / 60, engine.getLayoutMetrics(), engine.getActivePlayers());
  const evs1 = engine.drainEvents();
  assert.ok(evs1.some((e) => e.kind === 'spy_deflect'), 'Wrong-color bullet must deflect');
  assert.equal(engine.enemies.length, 1, 'Spy survives wrong-color hit');

  // Player 1 (matching color) destroys the Spy threatening P2 -> spy kill + team assist!
  engine.bullets.push({
    id: 2,
    ownerId: p1.id,
    ownerSlot: p1.slot,
    color: p1.color.hex,
    x: 380,
    y: 545,
    vx: 0,
    vy: -600,
    radius: 6,
    damage: 40,
    pierce: 1,
    splashRadius: 0,
    charged: false,
    healsCoreOnKill: 0,
    hitIds: new Set(),
    ttl: 2,
  });

  engine.updateBullets(1 / 60, engine.getLayoutMetrics(), engine.getActivePlayers());
  engine.updateEnemies(1 / 60, engine.getLayoutMetrics(), engine.getActivePlayers());
  const evs2 = engine.drainEvents();

  assert.equal(engine.enemies.length, 0, 'Matching-color player destroys Spy on shared battlefield');
  assert.equal(engine.spyKills, 1);
  assert.equal(engine.assistKills, 1, 'Saving a teammate closer to the enemy counts as a cover assist');
  assert.equal(p1.assistKills, 1);
  assert.ok(evs2.some((e) => e.kind === 'enemy_kill' && e.assist === true));
});

test('Live mid-match disconnect recalibrates difficulty and unlocks orphaned Spies', () => {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({ hostName: 'P1' });
  const { player: p2 } = rm.addPlayer(room.code, { name: 'P2' });
  const { player: p3 } = rm.addPlayer(room.code, { name: 'P3' });
  const { player: p4 } = rm.addPlayer(room.code, { name: 'P4' });

  rm.startMatch(room.code, p1.id);
  assert.equal(room.engine.difficulty.playerCount, 4);
  assert.equal(room.engine.difficulty.tier.id, 'squad');

  // Add a Spy owned by P4
  room.engine.enemies.push({
    id: 500,
    kind: 'spy',
    x: 200,
    y: 200,
    vx: 0,
    vy: 0,
    dirY: 1,
    radius: 20,
    hp: 30,
    maxHp: 30,
    color: p4.color.hex,
    spyOwnerId: p4.id,
    spyColor: p4.color.hex,
    scoreValue: 250,
    shootTimer: 999,
    wobblePhase: 0,
    hitFlash: 0,
  });

  // P4 disconnects mid-wave
  rm.removePlayer(room.code, p4.id);
  assert.equal(room.engine.difficulty.playerCount, 3);
  assert.equal(room.engine.difficulty.tier.id, 'duo-trio');
  assert.equal(room.engine.enemies[0].spyOwnerId, null, 'Orphaned Spy must unlock when owner leaves');
});

test('HTTP APIs and WebSocket multiplayer lifecycle work end-to-end', async () => {
  const { server } = createAppServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const netResp = await fetch(`${baseUrl}/api/network-info`);
    assert.equal(netResp.status, 200);
    const netData = await netResp.json();
    assert.equal(netData.maxPlayers, 10);

    const qrResp = await fetch(`${baseUrl}/api/qr?url=http://192.168.1.10:3000/?room=TEST`);
    assert.equal(qrResp.status, 200);
    const svg = await qrResp.text();
    assert.ok(svg.includes('<svg'), 'QR endpoint returns SVG');

    const scaleResp = await fetch(`${baseUrl}/api/scaling?wave=4`);
    const scaleData = await scaleResp.json();
    assert.equal(scaleData.table.length, 10);

    // Connect 2 real WebSocket clients
    const ws1 = new WebSocket(`ws://127.0.0.1:${port}`);
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}`);

    await Promise.all([
      new Promise((r) => ws1.once('open', r)),
      new Promise((r) => ws2.once('open', r)),
    ]);

    const code = await new Promise((resolve) => {
      ws1.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type === 'joined') resolve(m.code);
      });
      ws1.send(JSON.stringify({ type: 'create_room', name: 'HostPhone' }));
    });

    const joinedP2 = await new Promise((resolve) => {
      ws2.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type === 'joined') resolve(m);
      });
      ws2.send(JSON.stringify({ type: 'join_room', code, name: 'Phone2' }));
    });
    assert.equal(joinedP2.code, code);

    // Start match and confirm live shared-arena state snapshot arrives on Phone 2
    const stateSnap = await new Promise((resolve) => {
      ws2.on('message', (raw) => {
        const m = JSON.parse(String(raw));
        if (m.type === 'state') resolve(m);
      });
      ws1.send(JSON.stringify({ type: 'start_match' }));
    });

    assert.equal(stateSnap.state, 'playing');
    assert.equal(stateSnap.players.length, 2);
    assert.equal(stateSnap.metrics.layout, 'shared');
    assert.equal(stateSnap.metrics.worldW, CELL_W);
    assert.equal(stateSnap.difficulty.tierId, 'duo-trio');

    ws1.close();
    ws2.close();
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Audit regression fixes: charge fallback, shared spawns, deferred shards, boss reassign, NaN guard', () => {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({ hostName: 'P1', shipId: 'circle' });
  const { player: p2 } = rm.addPlayer(room.code, { name: 'P2', shipId: 'kite' });
  const { player: p3 } = rm.addPlayer(room.code, { name: 'P3', shipId: 'square' });
  rm.startMatch(room.code, p1.id);
  const engine = room.engine;

  // 1. NaN input guard & locked 0-degree straight fire + default auto-fire
  rm.handleInput(room.code, p1.id, { targetX: Number.NaN, targetY: Infinity, aimAngle: 0.9 });
  engine.step(1 / 60);
  assert.ok(Number.isFinite(p1.x) && Number.isFinite(p1.y), 'Player coords remain finite on NaN input');
  assert.equal(p1.aimAngle, 0, 'Firing angle must remain locked at 0 degrees');
  assert.ok(engine.bullets.length >= 1, 'Players auto-fire by default');

  // 2. All shared-arena enemy spawns stay inside [0, CELL_W] heading downward
  engine.enemies = [];
  const metrics = engine.getLayoutMetrics();
  for (let i = 0; i < 40; i += 1) {
    engine.spawnRegularEnemy(metrics, engine.getActivePlayers());
  }
  assert.ok(
    engine.enemies.every((e) => e.x > 0 && e.x < CELL_W && e.dirY === 1),
    'All shared-arena enemies spawn within arena width heading downward'
  );

  // 3. Charge shot ammo fallback when 1.0 <= ammo < 2.2
  engine.bullets = [];
  p1.ammo = 1.8;
  p1.fireTimer = 0;
  p1.chargeTime = 0.6;
  p1.input.charging = false;
  p1.input.releaseCharge = true;
  engine.updatePlayer(p1, 1 / 60);
  assert.equal(engine.bullets.length, 1, 'Low-ammo charge release falls back to normal shot instead of fizzling');

  // 4. Deferred splitter shards survive parent splash explosion
  engine.enemies = [
    {
      id: 777,
      kind: 'splitter',
      x: 200,
      y: 300,
      vx: 0,
      vy: 0,
      dirY: 1,
      radius: 22,
      hp: 10,
      maxHp: 44,
      color: '#FF7A00',
      spyOwnerId: null,
      spyColor: null,
      scoreValue: 160,
      shootTimer: 999,
      wobblePhase: 0,
      hitFlash: 0,
    },
  ];
  engine.bullets = [
    {
      id: 778,
      ownerId: p1.id,
      ownerSlot: p1.slot,
      color: p1.color.hex,
      x: 200,
      y: 320,
      vx: 0,
      vy: -2400, // very fast to also verify segment-to-circle collision (no tunneling)
      radius: 5,
      damage: 50,
      pierce: 1,
      splashRadius: 60,
      charged: true,
      healsCoreOnKill: 0,
      hitIds: new Set(),
      ttl: 2,
    },
  ];
  engine.updateBullets(1 / 60, metrics, engine.getActivePlayers());
  const shards = engine.enemies.filter((e) => e.kind === 'shard' && e.hp > 0);
  assert.equal(shards.length, 2, 'Both splitter shards survive same-tick parent splash');

  // 5. Boss color owner disconnect reassigns immediately
  engine.enemies = [];
  engine.spawnBoss(metrics, engine.getActivePlayers());
  const boss = engine.enemies[0];
  boss.bossColorOwnerId = p3.id;
  rm.removePlayer(room.code, p3.id);
  assert.notEqual(boss.bossColorOwnerId, p3.id, 'Boss color owner must reassign when owner disconnects');
});

test('HTTP fallback transport (/api/send, /api/poll, /api/disconnect) runs full multiplayer match without WebSockets', async () => {
  const { server } = createAppServer({ port: 0, host: '127.0.0.1' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const sendHttp = async (cid, msg) => {
    const r = await fetch(`${baseUrl}/api/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cid, msg }),
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  try {
    const c1 = await sendHttp('http_p1', { type: 'create_room', name: 'P1', layout: 'strip' });
    const joined = c1.messages.find((m) => m.type === 'joined');
    assert.ok(joined?.code, 'HTTP client 1 creates room');

    const c2 = await sendHttp('http_p2', { type: 'join_room', code: joined.code, name: 'P2' });
    assert.ok(c2.messages.some((m) => m.type === 'joined' && m.code === joined.code));

    await sendHttp('http_p1', { type: 'start_match' });
    await new Promise((r) => setTimeout(r, 80));

    const poll2 = await (await fetch(`${baseUrl}/api/poll?cid=http_p2`)).json();
    const stateMsg = poll2.messages.find((m) => m.type === 'state');
    assert.ok(stateMsg, 'HTTP client 2 receives live 60Hz game state via /api/poll');
    assert.equal(stateMsg.players.length, 2);

    await fetch(`${baseUrl}/api/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cid: 'http_p2' }),
    });
    const poll1 = await (await fetch(`${baseUrl}/api/poll?cid=http_p1`)).json();
    const lobbyUpdate = poll1.messages.find((m) => m.type === 'lobby');
    assert.equal(lobbyUpdate?.players.length, 1, 'Disconnect cleanly removes HTTP player');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Empty lobby room survives grace period for QR joins and prunes after expiry', () => {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({ layout: 'strip', hostName: 'Host1' });
  rm.removePlayer(room.code, p1.id);

  assert.ok(rm.getRoom(room.code), 'Room stays alive during 30s grace window');
  const joined = rm.addPlayer(room.code, { name: 'QRPhone' });
  assert.ok(joined.player, 'Second phone can still join room during grace window');
  assert.equal(room.hostId, joined.player.id, 'Joining player inherits Host cleanly');

  rm.removePlayer(room.code, joined.player.id);
  rm.pruneEmptyRooms(30_000, Date.now() + 31_000);
  assert.equal(rm.getRoom(room.code), null, 'Expired empty room is pruned cleanly');
});

test('Burst ammo limit triggers reload and longer hold fires stronger 3-tier special shot', () => {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({ hostName: 'P1', shipId: 'square' });
  rm.startMatch(room.code, p1.id);
  const engine = room.engine;

  // Exhaust burst ammo -> must enter reloading state and stop normal firing until refilled
  engine.bullets = [];
  p1.ammo = 0.5;
  p1.fireTimer = 0;
  p1.input.firing = true;
  p1.input.charging = false;
  engine.updatePlayer(p1, 1 / 60);
  assert.equal(p1.reloading, true, 'Exhausting burst ammo enters reloading state');
  assert.equal(engine.bullets.length, 0, 'Does not fire normal shots while reloading');

  // Holding longer produces a Tier 3 special 5-bolt spread shot
  p1.ammo = p1.maxAmmo;
  p1.reloading = false;
  p1.fireTimer = 0;
  p1.chargeTime = 1.55;
  p1.input.charging = false;
  p1.input.releaseCharge = true;
  engine.updatePlayer(p1, 1 / 60);
  assert.equal(engine.bullets.length, 5, 'Long hold (>=1.36s) fires Tier 3 5-bolt special salvo');
  assert.ok(engine.bullets.every((b) => b.charged && b.pierce >= 4 && b.splashRadius >= 78));

  // Merged Fire+Charge: fires normal shots while charging, reserving CHARGE_AMMO_COST
  engine.bullets = [];
  p1.ammo = 6;
  p1.reloading = false;
  p1.fireTimer = 0;
  p1.chargeTime = 0;
  p1.input.firing = true;
  p1.input.charging = true;
  p1.input.releaseCharge = false;
  engine.updatePlayer(p1, 1 / 60);
  assert.equal(engine.bullets.length, 1, 'Merged Fire+Charge still fires normal shot while charging');
  assert.ok(p1.ammo >= 2.2, 'Reserves enough ammo to release charged shot');
});

test('Versus PvP mode splits teams top/bottom, shoots across rift, and declares winner', () => {
  const rm = new RoomManager();
  const { room, player: p1 } = rm.createRoom({ hostName: 'P1', mode: 'versus', shipId: 'square' });
  const { player: p2 } = rm.addPlayer(room.code, { name: 'P2', shipId: 'triangle' });

  const started = rm.startMatch(room.code, p1.id);
  assert.equal(started.ok, true);
  const engine = room.engine;
  assert.equal(engine.mode, 'versus');
  assert.equal(p1.team, 'A');
  assert.equal(p2.team, 'B');
  assert.ok(p1.y > CELL_H / 2 && p2.y < CELL_H / 2, 'Teams spawn on opposite halves');

  // P2 (Team B) fires downward toward P1 (Team A)
  engine.bullets = [];
  p2.fireTimer = 0;
  p2.ammo = p2.maxAmmo;
  engine.fireBullet(p2, { damage: 100, bulletSpeed: 700, fireCooldown: 0.2, spread: 1, pierce: 1, splashRadius: 0, chargeMult: 2 }, 0);
  assert.ok(engine.bullets[0].vy > 0, 'Team B fires downward');

  // Place bullet right on P1 to test KO & Team A HP deduction
  p1.invulnTimer = 0;
  p1.hp = 50;
  engine.teamAHp = 100;
  engine.bullets[0].x = p1.x;
  engine.bullets[0].y = p1.y - 5;
  engine.step(1 / 60);

  assert.equal(p2.kills, 1, 'P2 scores KO');
  assert.equal(engine.teamAHp, 0, 'Team A HP drops on KO');
  assert.equal(engine.state, 'gameover');
  assert.equal(engine.winnerTeam, 'B');
});
