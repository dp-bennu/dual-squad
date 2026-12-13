/**
 * Dynamic Difficulty Scaling Engine for 1–10 Connected Devices (Co-op Defend Mode)
 *
 * Balances enemy density, HP, speed, cross-screen coordination mechanics (Color-Locked Spies,
 * Splitters, Cross-Screen Sweepers, Bosses), and shared Team Core HP based on the exact
 * active device count N (1..10) and current wave W (1..∞).
 */

export const MAX_PLAYERS = 10;

export const SQUAD_TIERS = [
  {
    id: 'solo',
    minPlayers: 1,
    maxPlayers: 1,
    label: 'SOLO',
    vnLabel: 'Tập Luyện (1 Máy)',
    bossEveryWaves: 5,
    features: ['Cơ bản', 'Tàu tiêu chuẩn & Phân tách từ Wave 3'],
    description: 'Chế độ 1 máy để làm quen. Không có Điệp viên khóa màu.',
  },
  {
    id: 'duo-trio',
    minPlayers: 2,
    maxPlayers: 3,
    label: 'DUO / TRIO',
    vnLabel: 'Song Đấu / Tam Giác (2–3 Máy)',
    bossEveryWaves: 5,
    features: ['Điệp viên khóa màu xuyên màn hình', 'Tàu bay chéo giữa các máy'],
    description: 'Mở khóa Điệp viên màu: chỉ người chơi cùng màu mới bắn trúng, buộc bắn chi viện sang máy đồng đội.',
  },
  {
    id: 'squad',
    minPlayers: 4,
    maxPlayers: 5,
    label: 'SQUAD',
    vnLabel: 'Tiểu Đội (4–5 Máy)',
    bossEveryWaves: 4,
    features: ['Tàu Phân Tách sớm', 'Đội hình càn quét ngang', 'Boss mỗi 4 Wave'],
    description: 'Mật độ địch tăng theo đường cong dưới tuyến tính, xuất hiện Tàu Phân Tách và Mini-Boss sớm hơn.',
  },
  {
    id: 'platoon',
    minPlayers: 6,
    maxPlayers: 7,
    label: 'PLATOON',
    vnLabel: 'Trung Đội (6–7 Máy)',
    bossEveryWaves: 4,
    features: ['Boss tuần tra xuyên 6–7 màn hình', 'Tỉ lệ Điệp viên cao', 'Tàu Giáp Nặng'],
    description: 'Kẻ địch băng ngang nhiều điện thoại liên tiếp; Boss đổi màu khiên buộc cả đội phối hợp.',
  },
  {
    id: 'armada',
    minPlayers: 8,
    maxPlayers: 10,
    label: 'ARMADA',
    vnLabel: 'Hạm Đội Tối Đa (8–10 Máy)',
    bossEveryWaves: 4,
    features: ['Chiến trường 8–10 màn hình', 'Đợt gọng kìm đồng bộ', 'Boss Dreadnought đa màu'],
    description: 'Thử thách tổ đội cực đại với gọng kìm đồng bộ, Boss Dreadnought siêu bền và khiên lõi gia cố.',
  },
];

export function clampPlayers(playerCount) {
  const n = Math.floor(Number(playerCount) || 1);
  return Math.max(1, Math.min(MAX_PLAYERS, n));
}

export function getSquadTier(playerCount) {
  const n = clampPlayers(playerCount);
  return (
    SQUAD_TIERS.find((t) => n >= t.minPlayers && n <= t.maxPlayers) ||
    SQUAD_TIERS[SQUAD_TIERS.length - 1]
  );
}

/**
 * Computes the complete difficulty profile for N active devices at Wave W.
 */
export function computeWaveDifficulty(playerCount, wave = 1) {
  const n = clampPlayers(playerCount);
  const w = Math.max(1, Math.floor(Number(wave) || 1));
  const tier = getSquadTier(n);

  // Shared Core HP scales sub-linearly so 10 phones have buffer against chaos,
  // yet leaks still hurt meaningfully.
  const teamMaxHp = Math.round(100 + (n - 1) * 35);

  // Total enemies per wave (sub-linear in N to preserve 60fps & clarity at 10 phones)
  const enemyCount = Math.round((5 + w * 2.2) * Math.pow(n, 0.85));

  // Enemy HP multiplier: scales with squad firepower + wave progression
  const hpMult = Number((1 + 0.18 * (n - 1) + 0.14 * (w - 1)).toFixed(2));

  // Enemy Speed multiplier: capped at 1.65x so Wi-Fi latency stays fair
  const speedMult = Number(
    Math.min(1.65, 1 + 0.035 * (n - 1) + 0.03 * (w - 1)).toFixed(2)
  );

  // Spawn interval (ms): faster across wider screen arrays, safe floor 320ms
  const spawnIntervalMs = Math.max(
    320,
    Math.round((1550 / Math.pow(n, 0.58)) * Math.pow(0.95, w - 1))
  );

  // Concurrent cap to keep mobile canvas smooth even with 10 phones
  const maxConcurrent = Math.min(70, Math.round(6 + n * 4.5 + w * 1.4));

  // Cross-screen lateral drift probability (forces enemies to cross phone borders)
  const crossScreenChance =
    n === 1 ? 0 : Number(Math.min(0.85, 0.25 + 0.07 * n).toFixed(2));

  // Color-locked Spy (Traitor) chance: only active when 2+ phones connected
  const spyChance =
    n <= 1
      ? 0
      : Number(
          Math.min(0.32, 0.08 + 0.025 * (n - 2) + 0.015 * Math.min(w, 10)).toFixed(2)
        );

  // Splitter ship chance (splits into 2 fast shards on death, often crossing borders)
  const splitterChance =
    w < 2 && n < 4
      ? 0
      : Number(Math.min(0.28, 0.06 + 0.02 * n + 0.012 * w).toFixed(2));

  // Armored Cruiser chance (slow, high HP, fires aimed bursts)
  const armoredChance =
    w < 2 && n < 3
      ? 0
      : Number(Math.min(0.24, 0.05 + 0.018 * n + 0.014 * w).toFixed(2));

  // Synchronized Pincer Flank wave event (for 6+ devices or wave >= 4)
  const pincerBurstSize = n >= 8 ? 4 : n >= 6 ? 3 : n >= 4 ? 2 : 1;

  // Boss Wave check
  const isBossWave = w % tier.bossEveryWaves === 0;
  const bossTier = isBossWave ? Math.floor(w / tier.bossEveryWaves) : 0;
  const bossHp = isBossWave
    ? Math.round(140 * Math.pow(n, 1.08) * (1 + 0.28 * (bossTier - 1)))
    : 0;

  // Core damage when an enemy breaches the death line
  const breachDamage = Math.round(12 + Math.min(8, Math.floor(w / 2)));

  // Score multiplier rewards larger coordinated squads
  const scoreMult = Number((1 + (n - 1) * 0.15).toFixed(2));

  // Composite Threat Rating (1.0 .. 10.0) for UI display
  const threatRating = Number(
    Math.min(
      10,
      1 + (n - 1) * 0.65 + (w - 1) * 0.35 + (isBossWave ? 1.0 : 0)
    ).toFixed(1)
  );

  return {
    playerCount: n,
    wave: w,
    tier,
    teamMaxHp,
    enemyCount,
    hpMult,
    speedMult,
    spawnIntervalMs,
    maxConcurrent,
    crossScreenChance,
    spyChance,
    splitterChance,
    armoredChance,
    pincerBurstSize,
    isBossWave,
    bossTier,
    bossHp,
    breachDamage,
    scoreMult,
    threatRating,
  };
}

/**
 * Generates a full 1..10 player comparison preview table (used in Lobby UI & tests).
 */
export function buildScalingTable(wave = 1) {
  const rows = [];
  for (let n = 1; n <= MAX_PLAYERS; n += 1) {
    rows.push(computeWaveDifficulty(n, wave));
  }
  return rows;
}
